"""Console SSH regression checks using only disposable local AsyncSSH endpoints.

Run from the Console root with Python 3.12, AsyncSSH and websocket-client.
Supply the trusted local backend executable as the only argument. No user data
directory, external network target, log contents or credentials are accepted.
"""
import asyncio
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

import asyncssh
import websocket

ROOT = Path.cwd()
LAB = ROOT / 'backend-rs/target/validation'
LOCAL = '127.0.0.1'
PASSWORD = secrets.token_hex(24)
NIST = ['ecdh-sha2-nistp256', 'ecdh-sha2-nistp384', 'ecdh-sha2-nistp521']
OLD_DH = 'diffie-hellman-group14-sha1'
IOS = NIST + [OLD_DH]
CTR = ['aes128-ctr', 'aes192-ctr', 'aes256-ctr']
SHA2 = ['hmac-sha2-256', 'hmac-sha2-512']
BASE = dict(kex_algs=['curve25519-sha256'], encryption_algs=['aes128-ctr'],
            mac_algs=['hmac-sha2-256'], compression_algs=['none'])

# Each row changes one capability unless the name indicates a combined profile.
# Keep success controls and ordering stable for comparison with earlier releases.
CASES = [
    ('baseline', {}),
    ('ios-mix', dict(kex_algs=IOS, key='ssh-rsa', encryption_algs=CTR, mac_algs=SHA2)),
    ('nist256', dict(kex_algs=NIST[:1])),
    ('dh14-sha256', dict(kex_algs=['diffie-hellman-group14-sha256'])),
    ('nist384', dict(kex_algs=NIST[1:2])),
    ('nist521', dict(kex_algs=NIST[2:])),
    ('curve-libssh', dict(kex_algs=['curve25519-sha256@libssh.org'])),
    ('sha1-kex', dict(kex_algs=[OLD_DH])),
    ('curve448', dict(kex_algs=['curve448-sha512'])),
    ('modern-first', dict(kex_algs=NIST + ['curve25519-sha256'], key='ssh-rsa')),
    ('mixed-with-legacy-mac', dict(kex_algs=IOS, key='ssh-rsa', mac_algs=['hmac-sha1'])),
    ('ed448-host', dict(key='ssh-ed448')),
    ('ctr192', dict(encryption_algs=['aes192-ctr'])),
    ('gcm128-only', dict(encryption_algs=['aes128-gcm@openssh.com'])),
    ('cbc-only', dict(encryption_algs=['aes128-cbc'])),
    ('ctr256', dict(encryption_algs=['aes256-ctr'])),
    ('cbc192-only', dict(encryption_algs=['aes192-cbc'])),
    ('cbc256-only', dict(encryption_algs=['aes256-cbc'])),
    ('ctr-control', {}),
    ('3des-only', dict(encryption_algs=['3des-cbc'])),
    ('ctr-legacy-mac', dict(mac_algs=['hmac-sha1'])),
    ('gcm256-legacy-mac-list', dict(encryption_algs=['aes256-gcm@openssh.com'], mac_algs=['hmac-sha1'])),
    ('gcm256', dict(encryption_algs=['aes256-gcm@openssh.com'])),
    ('interactive-only', {}),
    ('password-rejected', {}),
    ('slow-auth', {}),
    ('no-session', {}),
    ('pty-denied', {}),
    ('shell-denied', {}),
    ('closed-port', {}),
    ('trust-first', {}),
    ('trust-changed', {}),
    ('saved', {}),
    ('sftp-no-subsystem', {}),
    ('sftp-auth-rejected', {}),
    ('sftp-kex', dict(kex_algs=[OLD_DH])),
    ('sftp-gcm128', dict(encryption_algs=['aes128-gcm@openssh.com'])),
    ('sftp-ios', dict(kex_algs=IOS, key='ssh-rsa', encryption_algs=CTR, mac_algs=SHA2)),
    ('healthy-control', {}),
    ('breaker-1', dict(kex_algs=[OLD_DH])),
    ('breaker-2', dict(kex_algs=[OLD_DH])),
    ('breaker-3', dict(kex_algs=[OLD_DH])),
    ('healthy-after', {}),
]


class KexLog(logging.Handler):
    # Sequential attempts, no session output or general-purpose log collection.
    def emit(self, record):
        line = record.getMessage()
        if 'Key exchange alg: ' in line:
            self.last = line.split('Key exchange alg: ')[-1].strip()


kex_log = KexLog()
asyncssh.set_debug_level(2)
logging.getLogger('asyncssh').setLevel(logging.DEBUG)
logging.getLogger('asyncssh').addHandler(kex_log)


class Session(asyncssh.SSHServerSession):
    def __init__(self, stats):
        self.stats = stats

    def connection_made(self, chan):
        self.chan = chan

    def pty_requested(self, term_type, term_size, term_modes):
        self.stats['pty'] = self.stats['case'] != 'pty-denied'
        return self.stats['pty']

    def shell_requested(self):
        self.stats['shell'] = self.stats['case'] != 'shell-denied'
        return self.stats['shell']

    def session_started(self):
        self.chan.write('fixture-ready\n')


class Server(asyncssh.SSHServer):
    def __init__(self, stats):
        self.stats = stats
        self.mode = stats['case']

    def connection_made(self, conn):
        self.stats['tcp'] += 1
        self.conn = conn

    def begin_auth(self, username):
        self.stats['userauth'] = True
        return True

    def password_auth_supported(self):
        return self.mode != 'interactive-only'

    def kbdint_auth_supported(self):
        return self.mode == 'interactive-only'

    def get_kbdint_challenge(self, username, lang, submethods):
        self.stats['challenge_requested'] = True
        return False

    async def validate_password(self, username, password):
        self.stats['password_requests'] += 1
        self.stats['empty_requests'] += int(password == '')
        if self.mode in ('password-rejected', 'sftp-auth-rejected'):
            return False
        if self.mode == 'slow-auth':
            await asyncio.sleep(6.2)
        return username == 'fixture' and password == PASSWORD

    def auth_completed(self):
        self.stats['login'] = True
        self.stats['cipher'] = self.conn.get_extra_info('send_cipher')
        self.stats['mac'] = self.conn.get_extra_info('send_mac')

    def session_requested(self):
        if self.mode == 'no-session':
            return False
        return Session(self.stats)


class Client:
    def __init__(self, exe, profile):
        env = {**os.environ, 'NETRIX_DATA_DIR': str(profile), 'RUST_LOG': 'info'}
        for name in ('NETRIX_DEV', 'NETRIX_SECURITY_STUDIO', 'SSH_KNOWN_HOSTS_POLICY'):
            env.pop(name, None)
        self.token = secrets.token_hex(32)
        self.http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self.process = subprocess.Popen([str(exe), '--managed'], stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, env=env,
                                        creationflags=subprocess.CREATE_NO_WINDOW)

    def start(self):
        self.process.stdin.write((self.token + '\n').encode())
        self.process.stdin.flush()
        frame = self.process.stdout.readline().decode().strip()
        if not frame.startswith('NETRIX_LISTENING:'):
            raise RuntimeError('No listener announcement')
        self.addr = LOCAL + ':' + str(int(frame.split(':')[1]))
        self.post('/security/unlock', {'master_password': secrets.token_hex(25)})

    def close(self):
        self.process.stdin.close()
        try:
            if self.process.wait(timeout=20):
                raise RuntimeError('Sidecar exited abnormally')
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
            raise
        finally:
            self.process.stdout.close()

    def post(self, path, body):
        req = urllib.request.Request('http://' + self.addr + path, data=json.dumps(body).encode(),
                                     headers={'X-API-Token': self.token, 'Content-Type': 'application/json'})
        with self.http.open(req, timeout=35) as response:
            return json.load(response)

    def try_session(self, case, port):
        self.info = {}
        target = dict(hostname=LOCAL, port=port, username='fixture', password=PASSWORD)
        if case.startswith('sftp-') or case == 'saved':
            host = self.post('/hosts', {**target, 'name': case, 'connection_type': 'ssh'})
            if case.startswith('sftp-'):
                result = self.post('/sftp/hosts/' + str(host['id']) + '/probe', {})
                self.info = {k: result.get(k) for k in ('code', 'stage', 'retryable')}
                return result['status'], result.get('reason') or ''
            path = '/ws/terminal/' + str(host['id'])
        else:
            ticket = self.post('/sessions/quick-connect-tickets', {**target, 'type': 'ssh', 'timeout': 5})
            path = '/ws/quick-connect?ticket=' + ticket['ticket']
        ws = websocket.create_connection('ws://' + self.addr + path, timeout=25, http_no_proxy=[LOCAL],
                                         subprotocols=['netrix.v1', 'netrix-token.' + self.token])
        connected = False
        try:
            first = json.loads(ws.recv().removeprefix('__JSON__'))
            self.info = {k: first.get(k) for k in ('code', 'stage', 'retryable')}
            if first['type'] != 'connect':
                return first['type'], first.get('message', '')
            connected = True
            ws.send(json.dumps({'type': 'ready', 'session_id': first['session_id']}))
            ws.settimeout(1.5)
            try:
                for _ in range(8):
                    frame = ws.recv()
                    if isinstance(frame, bytes) and b'fixture-ready' in frame:
                        return 'banner', ''
                    if not frame or (isinstance(frame, str) and '"disconnect"' in frame):
                        return 'connected-then-closed', ''
            except websocket.WebSocketTimeoutException:
                pass
            return 'connected-no-banner', ''
        finally:
            if ws.connected and connected:
                try:
                    ws.send(json.dumps({'type': 'terminate'}))
                except (websocket.WebSocketException, OSError):
                    pass
            ws.close(timeout=1)


async def run(label, exe, work):
    client = Client(exe, work / label)
    rows = []
    listeners = {}
    reserved = []
    metadata = dict(build=label, sha256=hashlib.sha256(exe.read_bytes()).hexdigest(),
                    python=sys.version.split()[0], asyncssh=asyncssh.__version__,
                    websocket=websocket.__version__, observations=rows)
    report = LAB / ('ssh-compatibility-' + metadata['sha256'][:12] + '.json')
    try:
        await asyncio.to_thread(client.start)
        for case, changes in CASES:
            stats = dict(case=case, tcp=0, userauth=False, login=False,
                         password_requests=0, empty_requests=0)
            reuse = {'trust-changed': 'trust-first', 'breaker-2': 'breaker-1',
                     'breaker-3': 'breaker-1', 'healthy-after': 'healthy-control'}.get(case)
            if case == 'closed-port':
                sock = socket.socket()
                reserved.append(sock)
                sock.bind((LOCAL, 0))
                port = sock.getsockname()[1]
                stats['tcp'] = None
            elif reuse:
                server, bound = listeners[reuse]
                bound.clear()
                bound.update(stats)
                stats = bound
                if case == 'trust-changed':
                    server.update(server_host_keys=[asyncssh.generate_private_key('ssh-ed25519')])
                port = server.get_port()
            else:
                opts = {**BASE, **changes}
                key = asyncssh.generate_private_key(opts.pop('key', 'ssh-ed25519'))
                if case == 'sftp-ios':
                    remote = os.fsencode(work / 'empty')
                    opts.update(sftp_factory=lambda chan: asyncssh.SFTPServer(chan, chroot=remote),
                                encoding=None)
                server = await asyncssh.create_server(lambda st=stats: Server(st), LOCAL, 0,
                                                      server_host_keys=[key], config=None, **opts)
                listeners[case] = (server, stats)
                port = server.get_port()
            kex_log.last = None
            start = time.perf_counter()
            status, detail = await asyncio.to_thread(client.try_session, case, port)
            duration = round(time.perf_counter() - start, 3)
            if any(secret in detail for secret in (PASSWORD, client.token, str(work))):
                raise RuntimeError('Unexpected sensitive data in a response')
            detail = re.sub(r'127\.0\.0\.1:\d+', '<fixture>', detail)
            rows.append({**stats, **client.info, 'kex': kex_log.last, 'status': status,
                         'seconds': duration, 'detail': detail})
            report.write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
            print(label, case, status, stats['tcp'], duration, detail[:65], flush=True)
            await asyncio.sleep(0.04)
    finally:
        await asyncio.to_thread(client.close)
        for sock in reserved:
            sock.close()
        for listener, _ in listeners.values():
            listener.close()
        await asyncio.gather(*(s.wait_closed() for s, _ in listeners.values()))


    verify(rows)
    print('Passed', len(rows), 'cases. Report', report.name)


def verify(rows):
    expected = {
        'sha1-kex': 'ssh_kex_mismatch', 'curve448': 'ssh_kex_mismatch',
        'breaker-1': 'ssh_kex_mismatch', 'breaker-2': 'ssh_kex_mismatch',
        'breaker-3': 'ssh_kex_mismatch', 'sftp-kex': 'ssh_kex_mismatch',
        'mixed-with-legacy-mac': 'ssh_mac_mismatch', 'ctr-legacy-mac': 'ssh_mac_mismatch',
        'ed448-host': 'ssh_host_key_algorithm_mismatch', 'gcm128-only': 'ssh_cipher_mismatch',
        'sftp-gcm128': 'ssh_cipher_mismatch', 'cbc-only': 'ssh_cipher_mismatch',
        'cbc192-only': 'ssh_cipher_mismatch', 'cbc256-only': 'ssh_cipher_mismatch',
        '3des-only': 'ssh_cipher_mismatch', 'trust-changed': 'ssh_host_key_changed',
        'password-rejected': 'ssh_auth_rejected', 'sftp-auth-rejected': 'ssh_auth_rejected',
        'interactive-only': 'ssh_auth_interactive', 'slow-auth': 'connection_timeout',
        'no-session': 'ssh_channel_denied', 'pty-denied': 'ssh_pty_denied',
        'shell-denied': 'ssh_shell_denied', 'closed-port': 'tcp_refused',
    }
    stages = {
        'ssh_kex_mismatch': 'negotiation', 'ssh_mac_mismatch': 'negotiation',
        'ssh_cipher_mismatch': 'negotiation', 'ssh_host_key_algorithm_mismatch': 'negotiation',
        'ssh_host_key_changed': 'identity', 'ssh_auth_rejected': 'authentication',
        'ssh_auth_interactive': 'authentication', 'connection_timeout': 'authentication',
        'ssh_channel_denied': 'channel', 'ssh_pty_denied': 'pty',
        'ssh_shell_denied': 'shell', 'tcp_refused': 'tcp',
    }
    mismatches = []
    for item in rows:
        case = item['case']
        code = expected.get(case)
        status = {'sftp-auth-rejected': 'auth_failed', 'sftp-ios': 'supported',
                  'sftp-no-subsystem': 'unsupported'}.get(case, 'error' if code else 'banner')
        if item['status'] != status or item['code'] != code:
            mismatches.append((case, item['status'], item['code'], status, code))
        if item['empty_requests'] or item['password_requests'] > 1:
            mismatches.append((case, 'unexpected password attempts'))
        if item['tcp'] != (None if case == 'closed-port' else 1):
            mismatches.append((case, 'unexpected connection count', item['tcp']))
        if code and (item['retryable'] is not (case == 'closed-port') or item['stage'] != stages[code]):
            mismatches.append((case, 'wrong retry policy or stage', item['stage'], item['retryable']))
        if code and (code.endswith('_mismatch') or case == 'trust-changed') and item['userauth']:
            mismatches.append((case, 'reached authentication'))
        if case in ('password-rejected', 'sftp-auth-rejected') and item['password_requests'] != 1:
            mismatches.append((case, 'missing password request'))
        if case in ('ios-mix', 'sftp-ios') and item['kex'] != NIST[0]:
            mismatches.append((case, 'wrong ECDH preference'))
        if case == 'modern-first' and item['kex'] != 'curve25519-sha256':
            mismatches.append((case, 'wrong Curve25519 preference'))
    if [item['case'] for item in rows] != [case for case, _ in CASES] or mismatches:
        raise RuntimeError(f'Unexpected case results {mismatches}')


async def main():
    LAB.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='netrix-ssh-study-', dir=LAB) as directory:
        work = Path(directory).resolve()
        if work.parent != LAB.resolve():
            raise RuntimeError('Unexpected test directory')
        (work / 'empty').mkdir()
        if len(sys.argv) != 2:
            raise SystemExit('Expected the path to a trusted netrix_backend.exe')
        exe = Path(sys.argv[1]).resolve(strict=True)
        if exe.name.lower() != 'netrix_backend.exe':
            raise SystemExit('Expected netrix_backend.exe')
        await run('candidate', exe, work)


if __name__ == '__main__':
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    asyncio.run(asyncio.wait_for(main(), timeout=400))

import type { HostConnectionFields } from "../types/host";
import type { TerminalSessionStatus } from "./TerminalSessionController";

export function connectionTarget(host: HostConnectionFields): string {
  if (host.connection_type === "local") return host.local_command || "Default shell";
  if (host.connection_type === "serial") return host.serial_port || "Serial device";
  const address = host.hostname.includes(":") && !host.hostname.startsWith("[") ? `[${host.hostname}]` : host.hostname;
  return `${address}:${host.port}`;
}

export function connectionPhase(step: string | null): string | null {
  const labels: Record<string, string> = {
    resolving: "Resolving the host address",
    connecting: "Establishing the connection",
    authenticating: "Authenticating the session",
    session: "Preparing the terminal",
  };
  return step ? labels[step] || null : null;
}

const sshFailures = {
  ssh_kex_mismatch: ["SSH key exchange failed", "Netrix and the server couldn’t agree on a key exchange algorithm before login.", "Compare the server’s enabled key exchange methods with the technical details before reconnecting."],
  ssh_host_key_algorithm_mismatch: ["SSH host key algorithm unavailable", "The server and Netrix have no common host key algorithm.", "Ask the administrator to check the server’s host key algorithms. Keep the saved key."],
  ssh_cipher_mismatch: ["SSH encryption unavailable", "Netrix and the server have no common encryption algorithm.", "Ask the administrator to check which SSH ciphers are enabled."],
  ssh_mac_mismatch: ["SSH integrity check unavailable", "The selected encryption requires a compatible message authentication code (MAC).", "Ask the administrator to check the enabled SSH MAC algorithms."],
  ssh_compression_mismatch: ["SSH compression unavailable", "Netrix and the server have no common compression method.", "Ask the administrator to check the server’s SSH compression settings."],
  ssh_host_key_changed: ["Host identity needs attention", "The server presented a different host key.", "Verify the host fingerprint with its administrator before reconnecting."],
  ssh_trust_store_error: ["Host verification unavailable", "Netrix could not use the local trust store.", "Restore access to known_hosts and restart Netrix."],
  ssh_auth_interactive: ["Interactive login required", "The server requests keyboard-interactive authentication.", "This connection cannot answer interactive challenges. Ask the administrator about supported login methods."],
  ssh_auth_partial: ["Additional authentication required", "The server accepted one factor and requires another.", "Check the required login methods with the administrator."],
  ssh_auth_method_unsupported: ["Different login method required", "The server requires another SSH login method.", "Check the methods in Technical details and update the connection."],
  ssh_private_key_invalid: ["Couldn’t open the private key", "The local private key could not be read.", "Check the key format and passphrase."],
  ssh_auth_rejected: ["Authentication failed", "The server rejected the supplied credentials.", "Check the username and saved credential before retrying."],
  ssh_auth_interrupted: ["Login interrupted", "The connection ended during SSH authentication.", "Check the server connection before retrying."],
  ssh_channel_denied: ["Couldn’t open an SSH channel", "Login succeeded but the session channel did not open.", "Check session limits and permissions on the server."],
  ssh_pty_denied: ["Terminal request refused", "The server refused a pseudo-terminal after login.", "Check interactive terminal permission and terminal type."],
  ssh_shell_denied: ["Shell request refused", "SSH login succeeded but the server rejected the shell.", "Ask the administrator to verify shell access for this account."],
  ssh_channel_closed: ["SSH channel closed", "The server closed the channel before the shell was ready.", "Check session policy and server logs."],
  ssh_cooldown: ["Connection temporarily paused", "Repeated network failures paused connections to this SSH port.", "Check Technical details for the remaining wait."],
  dns_failed: ["Couldn’t resolve the host", "The hostname could not be resolved.", "Check the hostname, DNS and VPN."],
  connection_timeout: ["Connection timed out", "A connection step took too long.", "Check Technical details for the step that timed out."],
} as const;

export function legacySshCode(message: string): string | undefined {
  if (/\bno common (?:kex|ssh key exchange) algorithm\b/i.test(message)) return "ssh_kex_mismatch";
  if (/\bno common key algorithm\b/i.test(message)) return "ssh_host_key_algorithm_mismatch";
  if (/\bno common cipher algorithm\b/i.test(message)) return "ssh_cipher_mismatch";
  if (/\bno common mac algorithm\b/i.test(message)) return "ssh_mac_mismatch";
  if (/\bno common compression algorithm\b/i.test(message)) return "ssh_compression_mismatch";
  if (/host key mismatch/i.test(message)) return "ssh_host_key_changed";
  if (/authentication failed/i.test(message)) return "ssh_auth_rejected";
  return undefined;
}

export function connectionFeedback(host: HostConnectionFields, status: TerminalSessionStatus, error: string | null, vaultLocked: boolean, sessionUnavailable: boolean, code?: string | null) {
  const local = host.connection_type === "local", serial = host.connection_type === "serial";
  if (status === "connected") return { title: "Your terminal is ready", description: "The session is connected. Opening your terminal…", hint: "" };
  if (status === "connecting") return {
    title: local ? "Starting your shell" : serial ? "Opening the serial port" : "Connecting…",
    description: "Your terminal will open as soon as the session is ready.",
    hint: "",
  };
  if (sessionUnavailable) return { title: "This session has ended", description: "The previous session is no longer available.", hint: "Start a new session to connect again." };
  if (vaultLocked) return { title: "Unlock to connect", description: "The saved credentials are protected by your vault.", hint: "" };
  if (host.connection_type === "ssh") {
    const kind = code || legacySshCode(error ?? "");
    if (kind && Object.prototype.hasOwnProperty.call(sshFailures, kind)) {
      const [title, description, hint] = sshFailures[kind as keyof typeof sshFailures];
      return { title, description, hint };
    }
  }
  const message = (error || "").toLowerCase();
  if (host.connection_type === "ssh" && /host key|fingerprint|known_hosts/.test(message)) return { title: "Host identity needs attention", description: "The server identity could not be verified.", hint: "Verify the host fingerprint with its administrator before reconnecting." };
  if (!local && !serial && /authentication|authenticate|permission denied|incorrect password|invalid password/.test(message)) return { title: "Authentication failed", description: "The host did not accept the supplied credentials.", hint: "Check the username and saved password or private key in the host settings." };
  if (status === "disconnected") return { title: "Session disconnected", description: "The terminal connection has ended.", hint: "Reconnect when you are ready to continue." };
  if (local) return { title: "Couldn’t start the shell", description: "The local terminal could not be opened.", hint: "Check the shell command and working directory in the host settings." };
  if (serial) return { title: "Couldn’t open the device", description: "The serial port is not available.", hint: "Check the device connection, port name and whether another app is using it." };
  if (/timed? ?out|timeout|did not properly respond|failed to respond/.test(message)) return { title: "The host didn’t respond", description: "The connection attempt timed out before a session was established.", hint: "Check the address, VPN or network connection, and whether the host is reachable." };
  if (/refused/.test(message)) return { title: "Connection refused", description: "The destination refused this connection.", hint: `Check that the ${host.connection_type.toUpperCase()} service is running on port ${host.port}.` };
  return { title: "Couldn’t connect", description: "The connection could not be established.", hint: "Check the host settings and connection details below before trying again." };
}

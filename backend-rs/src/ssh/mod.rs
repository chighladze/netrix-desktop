mod authentication;
mod breaker;
pub mod command;
pub mod failure;
pub mod known_hosts;
pub mod local_pty;
pub mod manager;
mod negotiation;
pub mod saved_host;
pub mod sftp;
pub mod sftp_transfers;
mod shell;
pub mod telnet;
pub mod tunnels;

pub use manager::SessionManager;
pub use sftp::SftpManager;

pub(crate) const MAX_CONNECT_ERROR_CHARS: usize = 220;

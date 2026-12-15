//! Public, bounded SSH failures. Never send raw library errors or key material.
use crate::ssh::known_hosts::HostKeyResult;
use std::io::ErrorKind;
use tokio::time::{timeout_at, Instant};

#[derive(Debug, Clone, serde::Serialize, thiserror::Error)]
#[error("{detail}")]
pub struct ConnectionFailure {
    pub code: &'static str,
    pub stage: &'static str,
    pub retryable: bool,
    #[serde(skip)]
    pub detail: String,
}

impl ConnectionFailure {
    pub(crate) fn capability_status(&self) -> &'static str {
        if self.stage == "authentication"
            && self.code != "connection_timeout"
            && self.code != "ssh_auth_interrupted"
        {
            "auth_failed"
        } else {
            "error"
        }
    }

    pub(super) fn stop(code: &'static str, stage: &'static str, detail: impl Into<String>) -> Self {
        Self {
            code,
            stage,
            retryable: false,
            detail: detail.into(),
        }
    }

    pub(super) fn network(error: &std::io::Error) -> Self {
        let (code, detail) = match error.kind() {
            ErrorKind::ConnectionRefused => (
                "tcp_refused",
                "TCP connection refused. Check the SSH service and port.",
            ),
            ErrorKind::NetworkUnreachable | ErrorKind::HostUnreachable => (
                "network_unreachable",
                "Network route unavailable. Check the VPN and routing.",
            ),
            ErrorKind::TimedOut => return Self::timeout("tcp"),
            ErrorKind::PermissionDenied => {
                return Self::stop(
                    "tcp_denied",
                    "tcp",
                    "TCP connection blocked by local policy.",
                )
            }
            _ => (
                "tcp_connect_failed",
                "Could not open a TCP connection. Check the address, port and network.",
            ),
        };
        Self {
            retryable: true,
            ..Self::stop(code, "tcp", detail)
        }
    }

    pub(super) fn timeout(stage: &'static str) -> Self {
        let step = match stage {
            "dns" => "resolving the host address",
            "tcp" => "opening the TCP connection",
            "handshake" => "waiting for the SSH handshake",
            "authentication" => "waiting for SSH authentication",
            "channel" => "opening the SSH session channel",
            "pty" => "requesting a pseudo-terminal",
            "shell" => "waiting for shell acceptance",
            "sftp_queue" => "waiting for a local SFTP connection slot",
            "sftp" => "starting the SFTP subsystem",
            _ => "starting the session",
        };
        Self {
            retryable: matches!(stage, "dns" | "tcp" | "handshake"),
            ..Self::stop("connection_timeout", stage, format!("Timed out {step}."))
        }
    }

    pub(super) fn handshake(error: &anyhow::Error, key: Option<&HostKeyResult>) -> Self {
        match key {
            Some(HostKeyResult::Mismatch { .. }) => Self::stop(
                "ssh_host_key_changed", "identity",
                "SSH host key mismatch detected. Verify the fingerprint with the administrator before replacing a known key.",
            ),
            Some(HostKeyResult::StorageError { message }) => Self::stop(
                "ssh_trust_store_error", "identity",
                if message.contains("could not be loaded") {
                    "SSH trust store could not be loaded. Restore known_hosts and restart Netrix."
                } else {
                    "SSH host key verification failed. Check access to the local trust store."
                },
            ),
            _ => {
                if let Some(failure) = super::negotiation::mismatch(error) {
                    return failure;
                }
                if let Some(error) = error.downcast_ref::<std::io::Error>() {
                    return Self::network(error);
                }
                Self::stop("ssh_handshake_failed", "handshake",
                    "SSH handshake failed. Verify that this port serves SSH and check the server logs.")
            }
        }
    }
}

pub(super) async fn within<T>(
    deadline: Instant,
    stage: &'static str,
    operation: impl std::future::Future<Output = T>,
) -> Result<T, ConnectionFailure> {
    if Instant::now() >= deadline {
        return Err(ConnectionFailure::timeout(stage));
    }
    timeout_at(deadline, operation)
        .await
        .map_err(|_| ConnectionFailure::timeout(stage))
}

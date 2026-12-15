//! Authentication for independent terminal, exec, tunnel and SFTP transports.
use super::failure::ConnectionFailure as Failure;
use russh::client::{AuthResult, Handle, Handler};
use russh::keys::{ssh_key::Algorithm, PrivateKeyWithHashAlg};
use russh::MethodKind;
use std::sync::Arc;

fn interrupted(_: russh::Error) -> Failure {
    Failure::stop(
        "ssh_auth_interrupted",
        "authentication",
        "SSH authentication was interrupted. Check the server connection.",
    )
}

fn rejection(result: AuthResult, attempted: MethodKind) -> Result<(), Failure> {
    let AuthResult::Failure {
        partial_success,
        remaining_methods,
    } = result
    else {
        return Ok(());
    };
    let (code, message) = if partial_success {
        (
            "ssh_auth_partial",
            "The server accepted one factor and requires additional authentication.",
        )
    } else if *remaining_methods == [MethodKind::KeyboardInteractive] {
        ("ssh_auth_interactive", "The server requests keyboard-interactive authentication. This connection does not support interactive challenges.")
    } else if !remaining_methods.is_empty() && !remaining_methods.contains(&attempted) {
        (
            "ssh_auth_method_unsupported",
            "Authentication failed. The server offers other SSH authentication methods.",
        )
    } else {
        (
            "ssh_auth_rejected",
            "Authentication failed. Verify the username and configured credential before retrying.",
        )
    };
    let mut detail = message.to_owned();
    if !remaining_methods.is_empty() {
        let names: Vec<&str> = remaining_methods.iter().take(6).map(Into::into).collect();
        detail.push_str(" Available methods include ");
        detail.push_str(&names.join(", "));
        detail.push('.');
    }
    Err(Failure::stop(code, "authentication", detail))
}

pub(super) async fn authenticate<H: Handler>(
    handle: &mut Handle<H>,
    username: &str,
    password: Option<&str>,
    private_key: Option<&str>,
    passphrase: Option<&str>,
) -> Result<(), Failure> {
    if let Some(data) = private_key {
        let pair = russh::keys::decode_secret_key(data, passphrase).map_err(|_| {
            Failure::stop(
                "ssh_private_key_invalid",
                "authentication",
                "The local private key could not be opened. Check its format and passphrase.",
            )
        })?;
        let hash = if matches!(pair.algorithm(), Algorithm::Rsa { .. }) {
            handle
                .best_supported_rsa_hash()
                .await
                .map_err(interrupted)?
                .flatten()
        } else {
            None
        };
        let key = PrivateKeyWithHashAlg::new(Arc::new(pair), hash);
        let result = handle
            .authenticate_publickey(username, key)
            .await
            .map_err(interrupted)?;
        if !matches!(&result, AuthResult::Failure { remaining_methods, .. }
            if password.is_some() && remaining_methods.contains(&MethodKind::Password))
        {
            return rejection(result, MethodKind::PublicKey);
        }
    }
    if let Some(password) = password {
        let result = handle
            .authenticate_password(username, password)
            .await
            .map_err(interrupted)?;
        return rejection(result, MethodKind::Password);
    }
    // Only an intentionally credential-free connection can send SSH "none".
    let result = handle
        .authenticate_none(username)
        .await
        .map_err(interrupted)?;
    rejection(result, MethodKind::None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interactive_is_required_only_if_it_is_the_only_remaining_method() {
        let mut methods = russh::MethodSet::empty();
        methods.push(MethodKind::PublicKey);
        methods.push(MethodKind::KeyboardInteractive);
        for code in ["ssh_auth_method_unsupported", "ssh_auth_rejected"] {
            let err = rejection(
                AuthResult::Failure {
                    remaining_methods: methods.clone(),
                    partial_success: false,
                },
                MethodKind::Password,
            )
            .unwrap_err();
            assert_eq!(err.code, code);
            assert!(err.detail.contains("publickey, keyboard-interactive"));
            assert!(!err.retryable);
            methods.push(MethodKind::Password);
        }
    }

    #[test]
    fn rejection_distinguishes_method_rejection_and_partial_success() {
        for (method, partial, code) in [
            (
                MethodKind::KeyboardInteractive,
                false,
                "ssh_auth_interactive",
            ),
            (MethodKind::PublicKey, false, "ssh_auth_method_unsupported"),
            (MethodKind::Password, true, "ssh_auth_partial"),
            (MethodKind::Password, false, "ssh_auth_rejected"),
        ] {
            let mut remaining_methods = russh::MethodSet::empty();
            remaining_methods.push(method);
            let err = rejection(
                AuthResult::Failure {
                    remaining_methods,
                    partial_success: partial,
                },
                MethodKind::Password,
            )
            .unwrap_err();
            assert_eq!(err.code, code);
            assert!(!err.retryable);
        }
    }
}

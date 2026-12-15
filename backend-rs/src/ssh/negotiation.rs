use russh::{kex, AlgorithmKind, Preferred};

use super::{failure::ConnectionFailure, MAX_CONNECT_ERROR_CHARS};

const EXTENSIONS: [kex::Name; 4] = [
    kex::EXTENSION_SUPPORT_AS_CLIENT,
    kex::EXTENSION_SUPPORT_AS_SERVER,
    kex::EXTENSION_OPENSSH_STRICT_KEX_AS_CLIENT,
    kex::EXTENSION_OPENSSH_STRICT_KEX_AS_SERVER,
];

pub(super) fn preferred_algorithms() -> Preferred {
    let mut preferred = Preferred::default();
    // Keep russh's existing choices first and its extension markers last.
    // RFC 9142 section 3.1 recommends all three named ECDH curves.
    let methods = preferred.kex.to_mut();
    let end = methods
        .iter()
        .position(|method| EXTENSIONS.contains(method))
        .unwrap_or(methods.len());
    methods.splice(
        end..end,
        [
            kex::ECDH_SHA2_NISTP256,
            kex::ECDH_SHA2_NISTP384,
            kex::ECDH_SHA2_NISTP521,
        ],
    );
    preferred
}

pub(super) fn mismatch(error: &anyhow::Error) -> Option<ConnectionFailure> {
    let russh::Error::NoCommonAlgo { kind, theirs, .. } = error.downcast_ref::<russh::Error>()?
    else {
        return None;
    };
    let (code, label) = match kind {
        AlgorithmKind::Kex => ("ssh_kex_mismatch", "key exchange"),
        AlgorithmKind::Key => ("ssh_host_key_algorithm_mismatch", "host key"),
        AlgorithmKind::Cipher => ("ssh_cipher_mismatch", "encryption"),
        AlgorithmKind::Mac => ("ssh_mac_mismatch", "integrity (MAC)"),
        AlgorithmKind::Compression => ("ssh_compression_mismatch", "compression"),
    };
    // The peer controls these names. Extension markers can appear in russh's
    // list alongside actual methods. Only display whole, printable identifiers.
    let mut message = format!("No common SSH {label} algorithm.");
    let mut separator = " Server offered ";
    for name in theirs {
        if !(1..=64).contains(&name.len())
            || EXTENSIONS.iter().any(|marker| marker.as_ref() == name)
            || !name.bytes().all(|b| {
                b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'@' | b'+' | b'/')
            })
        {
            continue;
        }
        if message.len() + separator.len() + name.len() + "...".len() > MAX_CONNECT_ERROR_CHARS {
            message.push_str("...");
            break;
        }
        message.push_str(separator);
        message.push_str(name);
        separator = ", ";
    }
    Some(ConnectionFailure::stop(code, "negotiation", message))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kex_preserves_default_order_and_excludes_sha1_and_none() {
        let preferred = preferred_algorithms();
        let defaults = Preferred::default();
        let existing: Vec<_> = preferred
            .kex
            .iter()
            .copied()
            .filter(|method| defaults.kex.contains(method))
            .collect();
        assert_eq!(existing, defaults.kex.as_ref());
        for method in [
            kex::DH_G1_SHA1,
            kex::DH_G14_SHA1,
            kex::DH_GEX_SHA1,
            kex::NONE,
        ] {
            assert!(!preferred.kex.contains(&method));
        }
    }

    #[test]
    fn kex_diagnostic_limits_and_filters_untrusted_names() {
        let mut theirs = vec![
            "bad\nname".into(),
            "\x1b[31m".into(),
            "authentication failed".into(),
            "ext-info-s".into(),
            "kex-strict-s-v00@openssh.com".into(),
            "x".repeat(65),
            "custom-kex@example.test".into(),
        ];
        theirs.extend(vec!["a".repeat(64); 20]);
        let error = russh::Error::NoCommonAlgo {
            kind: AlgorithmKind::Kex,
            ours: vec!["client-list".into()],
            theirs,
        };
        let message = mismatch(&error.into()).unwrap().detail;
        assert!(message.starts_with(
            "No common SSH key exchange algorithm. Server offered custom-kex@example.test, "
        ));
        assert!(message.len() <= MAX_CONNECT_ERROR_CHARS);
        assert!(message.ends_with("..."));
        assert!(!message.contains("client-list"));
        assert!(mismatch(&russh::Error::KexInit.into()).is_none());
    }

    #[test]
    fn every_incompatible_offer_stops_retries_and_hides_client_and_control_data() {
        for (kind, code) in [
            (AlgorithmKind::Kex, "ssh_kex_mismatch"),
            (AlgorithmKind::Key, "ssh_host_key_algorithm_mismatch"),
            (AlgorithmKind::Cipher, "ssh_cipher_mismatch"),
            (AlgorithmKind::Mac, "ssh_mac_mismatch"),
            (AlgorithmKind::Compression, "ssh_compression_mismatch"),
        ] {
            let error = russh::Error::NoCommonAlgo {
                kind,
                ours: vec!["local".into()],
                theirs: vec!["a\nb".into(), "server-option".into()],
            };
            let failure = mismatch(&error.into()).unwrap();
            assert_eq!(failure.code, code);
            assert!(!failure.retryable);
            assert!(failure.detail.ends_with("Server offered server-option"));
            assert!(!failure.detail.contains("local"));
        }
    }
}

//! A queued request does not establish a usable remote terminal.
use super::failure::{within, ConnectionFailure as Failure};
use russh::{client, Channel, ChannelMsg};
use tokio::time::Instant;

async fn wait_for_reply(
    channel: &mut Channel<client::Msg>,
    early: &mut Vec<u8>,
    stage: &'static str,
) -> Result<(), Failure> {
    loop {
        match channel.wait().await {
            Some(ChannelMsg::Success) => return Ok(()),
            Some(ChannelMsg::Failure) if stage == "pty" => return Err(Failure::stop(
                "ssh_pty_denied", stage, "The server refused a pseudo-terminal. Check interactive terminal permission and terminal type.")),
            Some(ChannelMsg::Failure) => return Err(Failure::stop(
                "ssh_shell_denied", stage, "The server refused an interactive shell. Check shell access for this account.")),
            Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. }) => {
                if data.len() > 65536 - early.len() {
                    return Err(Failure::stop("ssh_early_output_limit", stage, "Too much SSH output before shell acceptance."));
                }
                early.extend_from_slice(&data);
            }
            Some(ChannelMsg::Close | ChannelMsg::Eof | ChannelMsg::ExitStatus { .. } | ChannelMsg::ExitSignal { .. }) | None =>
                return Err(closed(stage)),
            _ => {}
        }
    }
}

fn closed(stage: &'static str) -> Failure {
    Failure::stop(
        "ssh_channel_closed",
        stage,
        "The SSH channel closed before the shell was ready.",
    )
}

pub(super) async fn start(
    channel: &mut Channel<client::Msg>,
    term: &str,
    cols: u32,
    rows: u32,
    deadline: Instant,
) -> Result<Vec<u8>, Failure> {
    let mut early = Vec::new();
    within(deadline, "pty", async {
        channel
            .request_pty(true, term, cols, rows, 0, 0, &[])
            .await
            .map_err(|_| closed("pty"))?;
        wait_for_reply(channel, &mut early, "pty").await
    })
    .await??;
    within(deadline, "shell", async {
        channel
            .request_shell(true)
            .await
            .map_err(|_| closed("shell"))?;
        wait_for_reply(channel, &mut early, "shell").await
    })
    .await??;
    Ok(early)
}

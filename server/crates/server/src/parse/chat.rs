//! The match's chat: the parser's `chat_message` and `server_message` events as pack
//! [`ChatLine`]s (`CHT1`).

use std::collections::HashSet;

use ahash::AHashMap;
use demoviewer_pack::{
    ChatChannel, ChatKind, ChatLine, RoundInfo, CHAT_NO_PLAYER, MAX_CHAT_LINES, MAX_CHAT_TEXT_BYTES,
};
use parser::second_pass::game_events::GameEvent;

use super::events::{steamid_field, str_field};
use crate::pages::dropped;

/// Every typed line (`chat_message`) and server message (`server_message`) of the match, warmup
/// and the end-of-match screen included, each filed into the round it falls in (before the
/// first round: round 0; after the last: the last). Text is [`clean_text`]ed; a line left
/// empty is dropped, and so is a line equal in tick, kind, sender and text to one already
/// kept. Sorted by tick, at most [`MAX_CHAT_LINES`] (the earliest). A match with no rounds has
/// nowhere to file a line and gets none.
///
/// Why `nuke.dem` "has 57 `UM_SayText2` but 18 `chat_message` events": it has 19 typed lines,
/// with no duplicates and none without a sender. The 57 came from a logger on the parser's
/// message dispatch, which every one of the three parser passes (`props::run_passes`: ticks,
/// events, projectiles) runs, 19 × 3; only the events pass, which asks for every event, keeps
/// them. One of the 19 falls after the match's end (`cs_win_panel_match`), outside what
/// `events::convert` copies, hence 18. Upstream never drops a line whose sender it cannot
/// resolve: it writes a missing `user_steamid`, which becomes [`CHAT_NO_PLAYER`] here. The
/// dedupe guards against duplicate deliveries all the same.
pub(super) fn build(
    events: &[GameEvent],
    rounds: &[RoundInfo],
    players: &AHashMap<u64, usize>,
) -> Vec<ChatLine> {
    if rounds.is_empty() {
        return Vec::new();
    }
    let mut lines: Vec<ChatLine> = events
        .iter()
        .filter_map(|e| {
            let (kind, text, player, (channel, dead)) = match e.name.as_str() {
                "chat_message" => (
                    ChatKind::Say,
                    str_field(e, "chat_message")?,
                    steamid_field(e, "user_steamid")
                        .and_then(|s| players.get(&s))
                        .and_then(|&i| u8::try_from(i).ok())
                        .filter(|&i| i != CHAT_NO_PLAYER)
                        .unwrap_or(CHAT_NO_PLAYER),
                    channel(str_field(e, "chat_channel")),
                ),
                "server_message" => (
                    ChatKind::Server,
                    str_field(e, "server_message")?,
                    CHAT_NO_PLAYER,
                    (None, false),
                ),
                _ => return None,
            };
            let text = clean_text(text, kind == ChatKind::Server);
            if text.is_empty() {
                return None;
            }
            let round = rounds
                .partition_point(|r| r.start_tick <= e.tick)
                .saturating_sub(1);
            Some(ChatLine {
                round: round as u16,
                tick: e.tick,
                kind,
                player,
                channel,
                dead,
                text,
            })
        })
        .collect();
    lines.sort_by_key(|l| l.tick);
    let mut seen = HashSet::new();
    lines.retain(|l| seen.insert((l.tick, l.kind == ChatKind::Server, l.player, l.text.clone())));
    lines.truncate(MAX_CHAT_LINES);
    lines
}

/// A typed line's channel and whether its sender was dead, from its message name
/// (`Cstrike_Chat_AllDead`, `Cstrike_Chat_CT_Dead`, ...). No name: no channel, alive.
fn channel(name: Option<&str>) -> (Option<ChatChannel>, bool) {
    let Some(name) = name else {
        return (None, false);
    };
    let name = name.strip_prefix("Cstrike_Chat_").unwrap_or(name);
    let (name, dead) = match name
        .strip_suffix("_Dead")
        .or_else(|| name.strip_suffix("Dead"))
    {
        Some(rest) => (rest, true),
        None => (name, false),
    };
    let channel = match name {
        "All" => Some(ChatChannel::All),
        "CT" => Some(ChatChannel::Ct),
        "T" => Some(ChatChannel::T),
        "AllSpec" | "Spec" => Some(ChatChannel::Spec),
        _ => None,
    };
    (channel, dead)
}

/// `s` as a chat line's text: control characters and bidi embedding, override and isolate
/// controls dropped (as in [`crate::pages::escape`]), trailing whitespace trimmed, a server
/// line's leading `Console: ` stripped, and cut to [`MAX_CHAT_TEXT_BYTES`] at a char
/// boundary. HTML is left as it is: escaping is the page's job.
pub(crate) fn clean_text(s: &str, server: bool) -> String {
    let mut text: String = s.chars().filter(|&c| !dropped(c)).collect();
    if server {
        if let Some(rest) = text.strip_prefix("Console: ") {
            text = rest.to_string();
        }
    }
    if text.len() > MAX_CHAT_TEXT_BYTES {
        let mut end = MAX_CHAT_TEXT_BYTES;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
    }
    text.truncate(text.trim_end().len());
    text
}

#[cfg(test)]
mod tests {
    use super::super::events::test_events::{ev, user};
    use super::*;
    use parser::second_pass::variants::Variant;

    fn round(number: u16, start_tick: i32) -> RoundInfo {
        RoundInfo {
            number,
            start_tick,
            freeze_end_tick: start_tick + 10,
            end_tick: start_tick + 500,
            winner: 2,
            reason: String::new(),
            score_t: 0,
            score_ct: 0,
            samples: 0,
            post_end_tick: Some(start_tick + 600),
        }
    }

    fn rounds() -> Vec<RoundInfo> {
        vec![round(1, 100), round(2, 1000)]
    }

    fn players() -> AHashMap<u64, usize> {
        [(100, 0), (200, 1)].into_iter().collect()
    }

    fn say(tick: i32, steamid: u64, text: &str, channel: Option<&str>) -> GameEvent {
        let mut fields = vec![
            user(steamid),
            ("chat_message", Variant::String(text.into())),
        ];
        if let Some(c) = channel {
            fields.push(("chat_channel", Variant::String(c.into())));
        }
        ev("chat_message", tick, &fields)
    }

    fn server(tick: i32, text: &str) -> GameEvent {
        ev(
            "server_message",
            tick,
            &[("server_message", Variant::String(text.into()))],
        )
    }

    #[test]
    fn channels_and_dead_flags_come_from_the_message_name() {
        let cases = [
            (Some("Cstrike_Chat_All"), Some(ChatChannel::All), false),
            (Some("Cstrike_Chat_AllDead"), Some(ChatChannel::All), true),
            (Some("Cstrike_Chat_CT_Dead"), Some(ChatChannel::Ct), true),
            (Some("Cstrike_Chat_T"), Some(ChatChannel::T), false),
            (Some("Cstrike_Chat_AllSpec"), Some(ChatChannel::Spec), false),
            (Some("Cstrike_Chat_Spec"), Some(ChatChannel::Spec), false),
            (Some("Cstrike_Chat_Something"), None, false),
            (None, None, false),
        ];
        for (i, (name, channel, dead)) in cases.into_iter().enumerate() {
            let lines = build(
                &[say(200 + i as i32, 100, "hi", name)],
                &rounds(),
                &players(),
            );
            assert_eq!(lines.len(), 1, "{name:?}");
            assert_eq!(
                (lines[0].channel, lines[0].dead),
                (channel, dead),
                "{name:?}"
            );
            assert_eq!(lines[0].kind, ChatKind::Say);
            assert_eq!(lines[0].player, 0);
        }
    }

    #[test]
    fn a_sender_not_in_the_match_is_no_player() {
        let mut no_sender = say(200, 100, "hi", Some("Cstrike_Chat_All"));
        no_sender.fields.retain(|f| f.name != "user_steamid");
        let lines = build(
            &[say(200, 999, "hi", Some("Cstrike_Chat_All")), no_sender],
            &rounds(),
            &players(),
        );
        // Two lines, both without a player: equal in (tick, kind, player, text), so one stays.
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].player, CHAT_NO_PLAYER);
    }

    #[test]
    fn server_lines_lose_the_console_prefix_and_newline() {
        assert_eq!(
            clean_text("Console: alpha is ready\n", true),
            "alpha is ready"
        );
        // A player's line keeps a leading "Console: ".
        assert_eq!(clean_text("Console: hi", false), "Console: hi");
        let lines = build(
            &[server(200, "Console: alpha is ready\n")],
            &rounds(),
            &players(),
        );
        assert_eq!(lines.len(), 1);
        let l = &lines[0];
        assert_eq!(l.text, "alpha is ready");
        assert_eq!(l.kind, ChatKind::Server);
        assert_eq!(l.player, CHAT_NO_PLAYER);
        assert_eq!((l.channel, l.dead), (None, false));
    }

    #[test]
    fn control_and_bidi_characters_are_dropped() {
        assert_eq!(clean_text("a\u{202e}b\u{0}c", false), "abc");
        assert_eq!(clean_text("a\u{2066}b\u{2069}c  \t", false), "abc");
    }

    #[test]
    fn long_text_is_cut_at_a_char_boundary() {
        let t = clean_text(&"é".repeat(600), false);
        assert!(t.len() <= MAX_CHAT_TEXT_BYTES);
        assert_eq!(t, "é".repeat(MAX_CHAT_TEXT_BYTES / 2));
        let t = clean_text(&format!("a{}", "é".repeat(600)), false);
        assert!(t.len() <= MAX_CHAT_TEXT_BYTES && std::str::from_utf8(t.as_bytes()).is_ok());
    }

    #[test]
    fn empty_lines_are_dropped() {
        let lines = build(
            &[
                say(200, 100, " \u{202e}\n", Some("Cstrike_Chat_All")),
                server(300, "Console: "),
            ],
            &rounds(),
            &players(),
        );
        assert!(lines.is_empty());
    }

    #[test]
    fn lines_go_to_the_round_they_fall_in() {
        let lines = build(
            &[
                say(50, 100, "a", None),
                say(500, 100, "b", None),
                say(5000, 100, "c", None),
            ],
            &rounds(),
            &players(),
        );
        let got: Vec<u16> = lines.iter().map(|l| l.round).collect();
        assert_eq!(got, [0, 0, 1]);
        assert!(build(&[say(50, 100, "a", None)], &[], &players()).is_empty());
    }

    #[test]
    fn exact_duplicates_are_dropped_and_lines_sorted() {
        let lines = build(
            &[
                say(700, 100, "b", None),
                say(200, 100, "a", None),
                say(200, 100, "a", None),
                say(200, 200, "a", None),
                server(200, "a"),
                say(200, 100, "a2", None),
                say(201, 100, "a", None),
            ],
            &rounds(),
            &players(),
        );
        let got: Vec<(i32, u8, &str)> = lines
            .iter()
            .map(|l| (l.tick, l.player, l.text.as_str()))
            .collect();
        assert_eq!(
            got,
            [
                (200, 0, "a"),
                (200, 1, "a"),
                (200, CHAT_NO_PLAYER, "a"),
                (200, 0, "a2"),
                (201, 0, "a"),
                (700, 0, "b"),
            ]
        );
    }

    #[test]
    fn html_is_kept_as_text() {
        let s = "<img src=x onerror=alert(1)>";
        assert_eq!(clean_text(s, false), s);
        assert_eq!(
            build(&[say(200, 100, s, None)], &rounds(), &players())[0].text,
            s
        );
    }

    #[test]
    fn at_most_max_chat_lines_are_kept_the_earliest() {
        let events: Vec<GameEvent> = (0..=MAX_CHAT_LINES as i32)
            .rev()
            .map(|t| server(200 + t, "a"))
            .collect();
        let lines = build(&events, &rounds(), &players());
        assert_eq!(lines.len(), MAX_CHAT_LINES);
        assert_eq!(lines.last().unwrap().tick, 200 + MAX_CHAT_LINES as i32 - 1);
    }

    #[test]
    fn other_events_are_ignored() {
        assert!(build(
            &[ev("player_death", 200, &[user(100)])],
            &rounds(),
            &players()
        )
        .is_empty());
    }
}

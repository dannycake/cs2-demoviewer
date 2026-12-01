//! DVPK replay pack format: types, writer and reader.
//!
//! The byte layout is specified in `docs/pack.md` at the repository root.

mod format;
mod read;
mod types;
mod write;

pub use read::read;
pub use types::{
    flags, gear, quant, sample_tick, ChatChannel, ChatKind, ChatLine, Event, GrenadeTrack,
    GroundItem, InventoryChange, MapEntity, MapEntityChange, MapEntityKind, Match, MatchHeader,
    PlayerInfo, PlayerRank, PlayerTrack, RoundInfo, RoundTracks, CHAT_NO_PLAYER, MAX_CHAT_LINES,
    MAX_CHAT_TEXT_BYTES, PACK_VERSION,
};
pub use write::{write, write_limited, MAX_PACK_BYTES};

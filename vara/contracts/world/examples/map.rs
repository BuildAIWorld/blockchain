use world_map::{
    Distribution, GeographyView, Neighborhood, Placement, Rounds, World, WorldActivity, WorldAtlas,
    WorldExploration, WorldGrid, WorldMobility, WorldTiles, action::Recovery, funds::Settlement,
    manifest::Registration,
};
include!("../../shared/headers.rs");
headers!(
    World,
    Registration,
    WorldGrid,
    WorldTiles,
    WorldAtlas,
    GeographyView,
    Placement,
    Neighborhood,
    WorldMobility,
    WorldExploration,
    Rounds,
    Settlement,
    Recovery,
    Distribution,
    WorldActivity
);

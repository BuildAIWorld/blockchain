use world_map::{
    Distribution, GeographyView, Neighborhood, Partitions, Placement, Rounds, World, WorldActivity,
    WorldAtlas, WorldExploration, WorldGrid, WorldMobility, action::Recovery, funds::Settlement,
    manifest::Registration,
};
include!("../../shared/headers.rs");
headers!(
    World,
    Registration,
    WorldGrid,
    Partitions,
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

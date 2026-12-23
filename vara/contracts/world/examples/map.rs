use world_map::{
    Distribution, GeographyView, Neighborhood, Placement, Rounds, World, WorldAtlas,
    WorldExploration, WorldGrid, WorldMobility, WorldSurface, action::Recovery, funds::Settlement,
    manifest::Registration,
};
include!("../../shared/headers.rs");
headers!(
    World,
    Registration,
    WorldGrid,
    WorldSurface,
    WorldAtlas,
    GeographyView,
    Placement,
    Neighborhood,
    WorldMobility,
    WorldExploration,
    Rounds,
    Settlement,
    Recovery,
    Distribution
);

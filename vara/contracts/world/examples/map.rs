use world_map::{
    Distribution, GeographyView, Neighborhood, Partitions, Placement, Positions, Rounds, World,
    WorldActivity, WorldAtlas, WorldExploration, WorldGrid, WorldMobility, WorldRecords,
    action::Recovery, funds::Settlement, manifest::Registration,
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
    WorldActivity,
    WorldRecords,
    Positions
);

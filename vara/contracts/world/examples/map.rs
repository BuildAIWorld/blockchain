use world_map::{
    GeographyView, Neighborhood, Placement, Rounds, World, WorldAtlas, WorldExploration, WorldGrid,
    WorldMobility, WorldSurface, action::Recovery, funds::Settlement, manifest::Registration,
};
include!("../../headers.rs");
#[cfg(not(feature = "colocated"))]
use world_map::Distribution;
#[cfg(feature = "colocated")]
use world_map::{Estate, Operations};
#[cfg(not(feature = "colocated"))]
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
#[cfg(feature = "colocated")]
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
    Estate,
    Operations
);

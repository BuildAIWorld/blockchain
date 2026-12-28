use world_land::{
    ActivityLog, Delivery, Estate, Land, Operations, Trade, action::Recovery, funds::Settlement,
    manifest::Registration,
};
include!("../../shared/headers.rs");
headers!(
    Land,
    Registration,
    Delivery,
    Estate,
    Operations,
    Settlement,
    Recovery,
    Trade,
    ActivityLog
);

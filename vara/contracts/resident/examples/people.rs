use world_resident::{
    Access, Birth, Resident, ResidentIdentity, Residents, funds::Settlement, manifest::Registration,
};
include!("../../shared/headers.rs");
headers!(
    Resident,
    Registration,
    Residents,
    ResidentIdentity,
    Birth,
    Settlement,
    Access
);

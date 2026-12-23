// Executable design for docs/requirements/technical/world-registry.md. Host tests only.
// Every endpoint below receives an already authenticated caller and finalized
// state. The model does not grant authority to a contract or to the SDK.
mod catalog;
mod rules;
mod succession;

# Decision authority

The [charter](charter.rs) pins the ABI 40 Residents, WorldExploration, Settlement and Conversation headers. Verify exact peer selectors with `npm run check:foundations` from vara.

The charter binds the founding seats. Motions preserve exact preimages, votes and notice periods. Offices use independent epochs. Review exposes an immutable archive. Decisions can request a fixed admission or succession from the bound registry. The [program](../README.md) cannot move bonds or write inventory.

The charter dispatches rule updates to three Settlement services and window changes to Conversation. ABI 43 appends observation and grace to the five rule windows. Registration and grace must be positive and observation must span at least two blocks. Check both headers with the foundation build when changing either service.

The G1 leader uses `Governance.UpdateLimits`. At G2 and G3, action 4 of `Propose` binds SCALE `(u32,u32,(u8,u8,u8,u16,u16))` padded with 17 zero bytes. The fields are parent revision, activation height, personal survey limit, round entries, participants, purchase count and travel steps. Both Governance and World enforce the [shared bounds](../../shared/limits.rs). Execute requires quorum, technical approval and notice. A completed motion records dispatch. Verify acceptance and activation separately through World. The workshop manifest remains independent.

The native tests run the service execution path with a test clock and message outbox. They check the destination, exact arguments, execution height, replay and separation from workshop authorization for both G2 and G3.

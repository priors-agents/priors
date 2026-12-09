// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title PqBindingAnchor
/// @notice An anchor for ERC-8373 ("Post-Quantum Anchored Key-Binding", Draft) statements: one call publishes a
///         statement's bytes and its content-address, sha256 of those bytes, from the account that sends it. ERC-8373
///         asks that a binding's anchoring transaction be "sent from the classical address being bound": that address is
///         msg.sender here, so the transaction is the classical proof of possession and its block time the anchor time.
///         ERC-8373 defines no contract or interface for this; ops/pq-binding-runbook.md says why this one.
/// @dev    No storage, no owner, nothing to upgrade, pause or withdraw. Anyone may anchor any bytes: what an anchor proves
///         is that `account` published these bytes at this block, nothing about them. A reader takes an anchor only where
///         `account` is the address the statement names and the bytes are a well-formed statement (sdk/pq-binding.mjs,
///         web/pq-binding.js); a copy of someone else's statement is the copier's anchor and is ignored. The PQ key's own
///         signature (the genesis possession) is checked off chain: no FIPS 205 verifier is deployed on this chain.
///         Each call also emits ERC-8281's Recorded(digest, committer), so an ERC-8281 proof envelope (hash_function
///         "sha2-256", the statement as the observation bytes) can carry the anchor. It does not implement ERC-8281's
///         record(bytes32).
contract PqBindingAnchor {
    /// @notice ERC-8373's admission bound on a statement's canonical bytes: 2 x 2592 + 1024.
    uint256 public constant MAX_STATEMENT_BYTES = 6208;

    /// @notice `account` published `statement`, whose ERC-8373 content-address is `contentAddress` (sha256).
    event Anchored(address indexed account, bytes32 indexed contentAddress, bytes statement);
    /// @notice ERC-8281's event, the same signature and topics.
    event Recorded(bytes32 indexed digest, address indexed committer);

    error StatementSize(uint256 length);

    /// @notice Publish `statement` from msg.sender.
    /// @return contentAddress sha256(statement), the statement's ERC-8373 content-address
    function anchor(bytes calldata statement) external returns (bytes32 contentAddress) {
        if (statement.length == 0 || statement.length > MAX_STATEMENT_BYTES) revert StatementSize(statement.length);
        contentAddress = sha256(statement);
        emit Recorded(contentAddress, msg.sender);
        emit Anchored(msg.sender, contentAddress, statement);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {PqBindingAnchor} from "../src/PqBindingAnchor.sol";

/// The ERC-8373 anchor (src/PqBindingAnchor.sol, ops/pq-binding-runbook.md): what one call publishes, from whom, and
/// what it refuses. The known answer is ERC-8373's own published SLH-DSA binding statement
/// (test/vectors/erc-8373/pq-key-binding-v0.vectors.json, "kya-l4-pq-key-binding-v0-slh-dsa"): its content-address,
/// sha256 of its JCS bytes, is the vector's canonical_content_sha256.
contract PqBindingAnchorTest is Test {
    event Anchored(address indexed account, bytes32 indexed contentAddress, bytes statement);
    event Recorded(bytes32 indexed digest, address indexed committer);

    PqBindingAnchor internal anchorC;
    address internal constant ATTESTER = 0x613854463BB854225306b9b18bdb451A78430a73;
    address internal constant WRITER = 0x03af41aEb1EEa4DA0572bbb6AB1B4c5331F17aC7;
    bytes internal constant VECTOR = bytes(
        '{"algorithm":"SLH-DSA-SHA2-192s","bound_at":1785422037,"pq_pubkey":"638c79a2210c85e8cb349fc72a6583b7ff82e003ff02117f8f7f9d8cc3fb92a33e7496d987beb05f22bf12ecf34bc7aa","profile":"pq_key_binding.v0","schema":"kya.pq_key_binding.v0","secp256k1_pubkey":"0xFf9a176577Fb42b6bc9c19fd05a241e8fCd0ca14"}'
    );
    bytes32 internal constant VECTOR_CA = 0xb26a01590215926373544dc82d22fadc8d97c98debaae5d6ce8899b83ffd05da;

    function setUp() public {
        anchorC = new PqBindingAnchor();
    }

    function test_contentAddressIsErc8373s() public {
        vm.prank(ATTESTER);
        assertEq(anchorC.anchor(VECTOR), VECTOR_CA);
    }

    function test_emitsRecordedThenAnchoredFromTheSender() public {
        vm.expectEmit(true, true, false, true, address(anchorC));
        emit Recorded(VECTOR_CA, ATTESTER);
        vm.expectEmit(true, true, false, true, address(anchorC));
        emit Anchored(ATTESTER, VECTOR_CA, VECTOR);
        vm.prank(ATTESTER);
        anchorC.anchor(VECTOR);
    }

    /// Anyone may anchor any bytes, but the account is always the sender: a copy of another address's statement is
    /// that copier's anchor, which a reader ignores (it takes only the statement's own address's anchors).
    function test_theAccountIsAlwaysTheSender() public {
        vm.recordLogs();
        vm.prank(WRITER);
        anchorC.anchor(VECTOR);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 2);
        assertEq(logs[1].topics[0], keccak256("Anchored(address,bytes32,bytes)"));
        assertEq(address(uint160(uint256(logs[1].topics[1]))), WRITER);
        assertEq(logs[0].topics[0], 0xdca60c2087041cbb12d9a57628c6cad28ecbd0437e47c7ab6c3aa6e162bf4497); // ERC-8281's topic
        assertEq(address(uint160(uint256(logs[0].topics[2]))), WRITER);
    }

    function test_sizeBound() public {
        assertEq(anchorC.MAX_STATEMENT_BYTES(), 6208);
        bytes memory atLimit = new bytes(6208);
        assertEq(anchorC.anchor(atLimit), sha256(atLimit));
        vm.expectRevert(abi.encodeWithSelector(PqBindingAnchor.StatementSize.selector, 6209));
        anchorC.anchor(new bytes(6209));
        vm.expectRevert(abi.encodeWithSelector(PqBindingAnchor.StatementSize.selector, 0));
        anchorC.anchor("");
    }

    /// No storage: nothing is written, so there is no state to grief, no owner and nothing to upgrade.
    function test_writesNoStorage() public {
        vm.record();
        anchorC.anchor(VECTOR);
        (, bytes32[] memory writes) = vm.accesses(address(anchorC));
        assertEq(writes.length, 0);
    }

    function test_takesNoEther() public {
        vm.deal(ATTESTER, 1 ether);
        vm.prank(ATTESTER);
        (bool ok,) = address(anchorC).call{value: 1}(abi.encodeCall(PqBindingAnchor.anchor, (VECTOR)));
        assertFalse(ok);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "./StockVaultJumpWindow.t.sol";

/// GHSA-jvg2-6928-j97v (sonson0910): the resume rule of GHSA-4w7q-8vph-j5mr (a tape resumes after its last round only
/// while the feed still serves that round and published it within TAPE_FROM; otherwise it begins again where a new
/// tape begins) read a last round the feed cannot read, published moments ago, as one the feed had dropped: the tape
/// went back to the first round of the last 20 days. Its rounds were recorded a second time (StockVaultHolds.record
/// says it never records a round twice), the unreadable round among them on the day of the second record (SV-19's
/// rule), which held new credit up to 14 days past its own day; a default in those days seized every token instead of
/// what is owed plus 20% (SV-11). And with the tape one round behind, record(feed, 1) moved its last round back ~20
/// days, so the tape read behind (HOLD_TAPE_BEHIND) and a waiting default's settle reverted until anyone recorded the
/// whole stretch again. The fix: a tape never goes back; the new tape's start is taken only when it comes after the
/// tape's last round.
///
/// Before the fix each test fails (the tape goes back); after it, each passes. The resume rule's other cases are
/// StockVault4w7qTest's and StockVault3vg6Test's, unchanged.
contract StockVaultJvg2Test is JumpWindowBase {
    event Recorded(address indexed feed, uint80 fromRound, uint80 throughRound);

    function _h() internal view returns (StockVaultHolds) {
        return vault.holds();
    }

    function _held(address feed) internal view returns (uint8) {
        return _h().lendStatus(address(vault), address(spy), feed, treasury, 1 days, 2500, 14 days);
    }

    /// The report's feed: rounds at $600 every 6 hours on day b + 1d, the round at b + 2d + 6h published last and
    /// unreadable; SPY priced by it, half a SPY opened and $100 drawn for 7 days. The keeper records it at once, so the
    /// tape's last round is the unreadable one.
    function _report() internal returns (GapFeed g, uint80 gapId, uint256 b, uint256 loanId) {
        b = (_now() / 1 days + 1) * 1 days;
        vm.warp(b + 1 days);
        g = new GapFeed(8, 600e8);
        vm.prank(owner);
        vault.setAsset(address(spy), address(g), 1 days, true, 5000, uint128(1000 * USDC));
        _open(AGENT_PK, AGENT, SHARE / 2);
        loanId = _borrow(agentOp, AGENT, 100 * USDC);
        for (uint256 t = b + 1 days + 6 hours; t <= b + 2 days + 6 hours; t += 6 hours) {
            g.set(600e8, t);
        }
        gapId = uint80(g.rounds());
        g.setGap(gapId);
        vm.warp(b + 2 days + 6 hours);
        vm.prank(anyone);
        _h().record(address(g), 10_000);
        (uint80 th,) = _h().tapes(address(g));
        assertEq(th, gapId, "the tape's last round is the unreadable one");
    }

    /// The next round published, record(g, 1) records it: the round after the tape's last, not one 20 days back.
    function test_lastRoundUnreadableButRecent_resumesAfterIt() public {
        (GapFeed g, uint80 gapId, uint256 b,) = _report();
        g.set(600e8, b + 2 days + 7 hours);
        vm.warp(b + 2 days + 7 hours);
        vm.expectEmit(true, false, false, true, address(_h()));
        emit Recorded(address(g), gapId + 1, gapId + 1);
        vm.prank(anyone);
        assertEq(_h().record(address(g), 1), gapId + 1, "the round after the tape's last");
    }

    /// The report's case: the tape recorded again the next day. The unreadable round is not recorded on that day too:
    /// its hold ends with its own day's window, and a default after that seizes owed + 20% and returns the rest.
    function test_unreadableRoundNotRecordedAgain_holdEndsWithItsDay_defaultFair() public {
        (GapFeed g,, uint256 b, uint256 loanId) = _report();
        for (uint256 t = b + 2 days + 12 hours; t <= b + 17 days + 1 hours; t += 6 hours) {
            g.set(600e8, t);
        }
        vm.warp(b + 3 days + 1 hours);
        vm.prank(anyone);
        _h().record(address(g), 10_000);
        vm.warp(b + 16 days + 23 hours);
        g.set(600e8, _now());
        vm.prank(anyone);
        _h().record(address(g), 10_000);
        assertEq(vault.lendStatus(address(spy)), vault.HOLD_PRICE_MOVED(), "its day (b + 2d) is still in the window");
        vm.warp(b + 17 days + 1 hours);
        g.set(600e8, _now());
        vm.prank(anyone);
        _h().record(address(g), 10_000);
        assertEq(vault.lendStatus(address(spy)), 0, "released with its day, as a round recorded once is");

        uint256 b0 = spy.balanceOf(agentOp);
        vm.prank(anyone);
        pool.markDefault(loanId);
        assertEq(spy.balanceOf(treasury), 200_466_666e9, "owed $100.23 + 20% at $600, rounded up");
        assertEq(spy.balanceOf(agentOp) - b0, SHARE / 2 - 200_466_666e9, "the rest back to the depositor");
    }

    /// The grief arm: a feed with 19 days of hourly rounds, the tape current through its unreadable latest round, one
    /// new round published. record(g, 1) records that round; the tape never reads behind.
    function test_recordOne_neverMovesTheTapeBack() public {
        uint256 b = (_now() / 1 days + 1) * 1 days + 19 days;
        vm.warp(b + 1 days - 19 days);
        GapFeed g = new GapFeed(8, 600e8); // rounds at b - 48d and b - 18d
        for (uint256 t = b + 1 days - 19 days + 1 hours; t <= b + 1 days; t += 1 hours) {
            g.set(600e8, t);
        }
        g.set(600e8, b + 1 days + 1 hours);
        uint80 gapId = uint80(g.rounds());
        g.setGap(gapId);
        vm.warp(b + 1 days + 1 hours);
        _h().record(address(g), 10_000);
        assertEq(_held(address(g)), 1, "the unreadable round holds (SV-19's rule)");
        g.set(600e8, b + 1 days + 2 hours);
        vm.warp(b + 1 days + 2 hours);
        assertEq(_h().record(address(g), 1), gapId + 1, "the round after the tape's last");
        assertEq(_held(address(g)), 1, "still the unreadable round's hold, never HOLD_TAPE_BEHIND");
        (uint80 th,) = _h().tapes(address(g));
        assertEq(th, gapId + 1);
    }
}

<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:5ca1ab1e5ca1ab1e5ca1ab1e5ca1ab1e5ca1ab1e -->
<!-- behaviorproof-digest:2f68d3c39871 -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**Behaviour change is not established.** · blocking: cannot be approved until repaired

> [!CAUTION]
> **BehaviorProof couldn't verify this catalogue entry's E2E proof:**
> - Accepted catalogue behaviour pays-by-card no longer has complete E2E proof.

### 🛠️ Code changed under these behaviours

- BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)
  - `src`: 0 new · 1 changed · 0 deleted

<details>
<summary>Evidence and next steps</summary>

- **Change counts:** **1 app file changed**
- **Whole suite:** 1 test · 1 gap in tests this PR does not change, in `report.json` — see `inventory.md`
- **1 gap:**
  - Test "pays by card" (e2e/payment.spec.ts) timed out after 5.0s: "waiting for PaymentCompleted".

- [ ] **Action gaps** — cover change-scoped behaviour gaps

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._
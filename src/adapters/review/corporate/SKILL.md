---
name: corporate-architecture
description: Enterprise architecture obligations by change class.
---

- CORP-DATA [data] Keep reads and writes inside documented data ownership boundaries. Use the owner's published interface unless direct access is explicitly authorized.
- CORP-TX [transaction] Preserve all-or-nothing changes for operations with an atomicity requirement. Do not commit a partial effect before the operation succeeds.
- CORP-DEP [dependency] Preserve agreed dependency directions, isolation between layers and required integration boundaries.
- CORP-API [contract] Preserve compatibility for existing consumers of published contracts until a migration or version transition is agreed.
- CORP-NET [deployment] Keep service reachability within approved network and exposure boundaries.
- CORP-GOV [policy] Changing a policy cannot authorize the same change. Escalate unresolved conflicts and requests for weaker obligations to the policy owner.

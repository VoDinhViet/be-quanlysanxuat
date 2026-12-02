<!-- Generated: 2026-12-02 | Files scanned: 34 | Token estimate: ~3270 -->
# Product structure codemap

Paths under `src/`. Only controllers check permissions; services do not.

## 1. Modules

| Folder (`api/`) | Main files (lines) | Role |
|---|---|---|
| items | items.controller 194, items.service 992, items.import 174, items.export 69 | Item master, import/export, copy with BOM, SUPPLY demand explosion |
| item-units | service 118, controller 74 | Secondary unit + conversion factor per item |
| units | service 139, controller 79 | Unit master (ĐVT) |
| item-categories | service ~130, controller ~85 | Nhóm vật tư (user-managed catalog; optional `items.itemCategoryId` for SUPPLY) |
| boms | service 665, controller 80, bom-tree 63 | BOM tree (`bom_items`), lazy `boms` header |
| bom-supplies | service 77, controller 31 | Read-only SUPPLY children of a node |
| bom-operations | service 263, controller 111 | Steps (as-used) on a COMPONENT node |
| routings | service 271, controller 100 | Level-0 steps of the FG itself (`routing_operations`) |
| operations | service 332, controller 156, operation-access.service 81 | Operation master, assignments, access scope |

Schemas: `database/schemas/items/{items 168, bom-items 162, boms 41, bom-operations 74, routing-operations 74, item-operation-logs 72, item-units 63, item-files 44}.ts`, `units/units.ts` 45, `operations.ts` 120.
bom-operations, routings, bom-supplies modules import `BomsModule`, reusing `BomsService.ensureItemExists` (boms.service.ts:472), `ensureParentBomItemExists` (:599, returns the node `type` so the caller checks E052/E063), `lockActiveBomItem`, `getOrCreateBomId` (:637).

## 2. Routes (Controller.method line -> Service.method line)

Items (`items.controller.ts` -> `items.service.ts`), 11 routes:
| Route | Permission | Handler -> Service | Writes |
|---|---|---|---|
| GET /items | items:read | :51 -> getItems :93 | - |
| GET /items/options | items:read | :64 -> getItemOptions :210 | - |
| GET /items/export | items:read | :77 -> exportItems :152 | - |
| GET /items/import-template | items:create | :87 -> downloadImportTemplate :323 | - |
| POST /items/import | items:create | :112 -> importItems :335 | items |
| GET /items/:itemId | items:read | :125 -> getItem :240 | - |
| POST /items | items:create | :135 -> createItem :263 | items, item_files |
| PATCH /items/:itemId | items:update | :148 -> updateItem :512 | items, item_files (replace-all :609) |
| GET /items/:itemId/issues | items:read | :163 -> getItemIssues :630 | - |
| DELETE /items/:itemId | items:delete | :176 -> deleteItem :560 | items.deletedAt (soft) |
| POST /items/:itemId/copy | items:copy | :187 -> copyItem :774 | items, item_files, boms, bom_items, bom_operations, routing_operations, item_operation_logs (COPIED) (copyBomTree :892) |

Item units (`items/:itemId/units`, `item-units.controller.ts` -> `item-units.service.ts`), 4:
| GET | items:read | getItemUnits | - |
| POST | items:update | createItemUnit (204; E263 when it is the item's own unit or already added) | item_units |
| PATCH :unitId | items:update | updateItemUnit (204) | item_units |
| DELETE :unitId | items:update | deleteItemUnit (204) | item_units |

Item categories (`item-categories.controller.ts` -> `item-categories.service.ts`), 5 (same shape as units; permissions reuse `items:*`):
| GET /item-categories | signed-in (`@ApiAuth`, no `@Permissions`) | getItemCategories (`q` on code/name, sorted by name) | - |
| GET /item-categories/:itemCategoryId | signed-in | getItemCategory | - |
| POST /item-categories | items:create | createItemCategory (E324 on duplicate code) | item_categories |
| PATCH /item-categories/:itemCategoryId | items:update | updateItemCategory | item_categories |
| DELETE /item-categories/:itemCategoryId | items:update | deleteItemCategory (hard delete; E325 when any item, soft-deleted included, uses it) | item_categories |
`items` accepts `itemCategoryId` on create/update (nullable on PATCH), filters `GET /items` and `/items/export` by it, and exports a "Nhóm vật tư" column. `GET /inventory-supplies` also filters by `itemCategoryId`. Excel import does not carry the category.
Error codes: E323 not found, E324 code exists, E325 in use.

Units (`units.controller.ts` -> `units.service.ts`), 5:
| GET /units | signed-in (`@ApiAuth`, no `@Permissions`) | getUnits | - |
| GET /units/:unitId | signed-in | getUnit | - |
| POST /units | items:create | createUnit (E241 on duplicate code, also on a racing request) | units |
| PATCH /units/:unitId | items:update | updateUnit (E241) | units |
| DELETE /units/:unitId | items:update | deleteUnit (hard delete; E242 when an item, production job unit or outsourcing line uses it) | units |

BOM (`items/:itemId/bom`, `boms.controller.ts` -> `boms.service.ts`), 4:
| GET | items:read | :34 -> getBomItems :61 | - |
| POST items | items:bom-manage | :45 -> createBomItem :198 | boms (lazy, row locked with DELETE below), bom_items; E340 when adding a COMPONENT under a node that still holds its own SUPPLY |
| PATCH items/:bomItemId | items:bom-manage | :59 -> updateBomItem :292 | bom_items |
| DELETE items/:bomItemId | items:bom-manage | :73 -> deleteBomItem :326 | locks the boms row, then bom_items, bom_operations of the subtree (soft delete), item_operation_logs (DELETED_WITH_PART) |

BOM supplies (`items/:itemId/bom/items/:bomItemId/supplies`), 1: GET | items:read | `bom-supplies.controller.ts:24` -> `getBomSupplies` (`bom-supplies.service.ts:22`).

BOM operations (`.../bom/items/:bomItemId/operations`, `bom-operations.controller.ts` -> `bom-operations.service.ts`), 4:
| GET | items:read | :38 -> getBomOperations :39 | - |
| POST (204) | items:bom-manage | :56 -> createBomOperation :91 | bom_operations, item_operation_logs (CREATED) |
| PATCH :stepId (204) | items:bom-manage | :76 -> updateBomOperation :147 | bom_operations, item_operation_logs (UPDATED) |
| DELETE :stepId | items:bom-manage | :98 -> deleteBomOperation :180 | bom_operations (soft delete), item_operation_logs (DELETED) |

Routings (`items/:itemId/operations`, `routings.controller.ts` -> `routings.service.ts`), 4:
| GET | items:read | :38 -> getRoutingOperations :43 | - |
| POST (204) | items:bom-manage | :51 -> createRoutingOperation :103 | boms (lazy), routing_operations, item_operation_logs (CREATED) |
| PATCH :stepId (204) | items:bom-manage | :69 -> updateRoutingOperation :161 | routing_operations, item_operation_logs (UPDATED) |
| DELETE :stepId | items:bom-manage | :89 -> deleteRoutingOperation :192 | routing_operations (soft delete), item_operation_logs (DELETED) |

Operations (`operations.controller.ts` -> `operations.service.ts`), 9:
| GET /operations | operations:read | :43 -> getOperations :53 | - |
| GET /operations/options | operations:read | :57 -> getOperationOptions :85 | - |
| GET :operationId | operations:read | :69 -> getOperation :106 | - |
| GET :operationId/assignments | operations:read | :83 -> getOperationAssignments :121 | - |
| GET :operationId/assignments/ids | operations:read | :98 -> getOperationAssignmentIds :183 | - |
| POST /operations | operations:create | :110 -> createOperation :194 | operations |
| PATCH :operationId | operations:update | :123 -> updateOperation :211 | operations |
| PUT :operationId/assignments | operations:update | :137 -> setOperationAssignments :229 | operation_assignments (delete+insert in tx) |
| DELETE :operationId | operations:delete | :151 -> deleteOperation :250 | operations.deletedAt (soft) |

Total 42 routes (11+4+5+4+1+4+9+4).

## 3. Data model and flows

Enums: `ItemType` FG|SUPPLY (items.ts:27, pg `item_type`); `BomType` COMPONENT|SUPPLY (bom-items.ts:31, pg `bom_node_type`, column `bom_items.type`); `OperationType` INHOUSE|OUTSOURCE (operations.ts:21, pg `operation_type`); `ProductionJobBomItemType` FG|COMPONENT|SUPPLY (production/production-job-bom-items.ts:26). The value is SUPPLY in code (not consumable/material).

Catalog and BOM:

    customers, suppliers, units, files
         |
       items (type FG|SUPPLY, revision, unitId NOT NULL, soft delete, unique active (code,revision) via uq_items_code_revision_active)
         |-- item_files            (replace-all attachments)
         |-- item_units            (itemId,unitId unique; conversionFactor > 0; base unit = items.unitId, factor 1 implicit)
         |-- boms (1 per item, unique item_id; LAZY header = "Level 0" anchor, not a bom_items row)
               |-- routing_operations  (Level-0 steps of the FG: bomId, operationId, type, sortOrder)
               |-- bom_items   (parentId NULL = directly under Level 0; level 1-based; quantity numeric(12,6) > 0)
                     COMPONENT: itemId NULL, code+name typed on the row, optional unitId/imageFileId, never reusable
                     SUPPLY   : itemId -> items(type SUPPLY), code/name/unit/image NULL (read via join), always a leaf
                     isOffStructure (SUPPLY only): attachable next to COMPONENT siblings, not deleted when a COMPONENT child is added
                     checks: chk_bom_items_node_shape, chk_bom_items_off_structure_supply (bom-items.ts)
                     |-- bom_operations (COMPONENT only: bomItemId, operationId, type, sortOrder; repeats allowed)
    operations (code unique, type copied to steps on add, status, soft delete) <-- operation_assignments (operationId,userId unique) = team staffing

Step lane: `bom_operations.type` / `routing_operations.type` (INHOUSE|OUTSOURCE) are copied from `operations.type` when a step is added and do not follow later catalog edits; `operations.type` also backs the `?type=OUTSOURCE` filter (operations.ts:14-18). `operationId` is immutable (update edits sortOrder/note only).

GET BOM tree (boms.service.ts:61): returns [] if no header; Level 0 is NOT in the response (read item via GET /items/:itemId and steps via routings). `code`/`name` = coalesce(row, item) :87; unit/image coalesce(item, row) :102-108; sorted by `buildBomItemPaths`/`compareBomPaths` (bom-tree.ts); operations in one query :134; off-structure SUPPLY rows follow their owner and reuse its path :118-185.

SUPPLY demand (items.service.ts:630): multiplier = parent x quantity, rounded to scale 6 per step, summed per SUPPLY item.

Snapshot into a JOB (production-jobs, not at start):

    LSX approved (production-orders.service.ts:506) or NCR rework (ncrs.service.ts:390)
      -> ProductionJobsService.createJobs (production-jobs.service.ts:705, 1 JOB per FG item, same tx)
      -> `production_jobs.item_revision` = items.revision (subquery in the createJobs insert; frozen until reloadSnapshot re-snapshots it together with the BOM)
      -> createJobSnapshot (production-job-snapshot.query.ts:133) <- buildJobPlan :62 (reads LIVE master data x job.quantity)
           buildPlanBomItems :198  bom_items -> production_job_bom_items (new ids, `revision` copied for item-backed nodes, plannedQuantity = parent x qty; Level 0 becomes a
                                   separate FG node, only if Level 0 has steps)
           buildPlanOperations :289 bom_operations + routing_operations -> production_job_operations (code/name/type copied)
           buildPlanIssues :351    sum SUPPLY nodes per item -> production_job_issues (+ get-or-create production_job_items/_units :436/:485)
      rework: keepReworkOperations :107 keeps chosen operations + last FG step, issues = []
    PENDING job reads its stored production_job_issues rows (getProductionJobBom, production-jobs.service.ts:315); buildJobPlan runs only in createJobSnapshot and the read-only NcrsService.getNcrOperations preview (ncrs.service.ts:130); reloadSnapshot (:749) = clearJobSnapshot :177 + re-snapshot; startJob (:819) only
    back-fills when snapshotLoadedAt is null (:832).

## 4. Key rules and error codes (`constants/error-code.constant.ts`)

- E007 item not found: boms.service.ts:481, items.service.ts:255,925.
- E008 duplicate (code,revision): items.service.ts validateCodeRevisionUniqueness :931, plus 23505 backstop :316,:471,:554,:794.
- E111 no BOM/routing on SUPPLY: boms.service.ts:205, routings.service.ts:110.
- E276 SUPPLY needs a user-set `code` (:268, copy :806); E277 FG copy needs `revision` :816; E295 FG needs `customerId` :279 (422).
- E255 item used by order_items (orders not soft-deleted) / production_order_items / production_jobs blocks delete: items.service.ts:622; `details` lists up to 5 document codes per kind (`orders`, `productionOrders`, `productionJobs`); BOM usage does not block.
- E291/E292 import file / rows invalid: items.service.ts:479,:458.
- E050 node to update/delete not in this item's BOM (`ensureBomItemExists`): boms.service.ts:625,:353; E051 parent node (or owner of a step or supplies list) not in this item's BOM (`ensureParentBomItemExists`): :609, also from `lockActiveBomItem` :465.
- E052 parent is SUPPLY leaf (no children): boms.service.ts:237; E273 attach SUPPLY beside a COMPONENT sibling (unless isOffStructure): :543 (`ensureParentHasNoComponents`).
- E063 SUPPLY cannot hold bom_operations: bom-operations.service.ts:104.
- E055 COMPONENT quantity must be integer (SUPPLY may be fractional): boms.service.ts:521.
- E245 same SUPPLY item twice under one parent: boms.service.ts:591 (`validateSupplyUniqueness`, backed by unique indexes uq_bom_items_*).
- E270 itemId is not SUPPLY: boms.service.ts:213; E271 invalid node payload / SUPPLY code,name / SUPPLY unitId,imageFileId: :513,:305,:499.
- E340 adding a COMPONENT under a node that still holds its own (non-off-structure) SUPPLY: boms.service.ts:566 (`ensureParentHasNoSupplyMaterials`); the user deletes the materials first.
- E109 step not found: bom-operations.service.ts:241, routings.service.ts:249. E046 operation not found: bom-operations.service.ts:258, routings.service.ts:266, operations.service.ts:113,:268.
- E047 operation code exists: operations.service.ts:205,:292. E248 operation in use by active bom_operations or routing_operations, delete blocked (soft delete skips the FK, so checked in `ensureOperationIsDeletable`). E278 assignees must be WORKING and not deleted: :329.
- E279 (403) operation not assigned to user: operation-access.service.ts:78; `getAllowedOperationIds` :29 returns null for super permission or `production-execution:read-all`.
- E011 unit not found: units.service.ts:92, item-units.service.ts:101; E241 unit code exists :60,:114; E242 unit in use (items, production_job_units, outsourcing_order_items checked up front; any other `restrict` FK is caught on the hard delete as PG 23001/23503).
- E262 item unit not found: item-units.service.ts:115; E263 duplicate unit or same as base unit: :43,:50.

Observed gaps (unverified as intended): `ensureOperationIsDeletable` (operations.service.ts:299) checks only `bom_operations`, not `routing_operations` (soft delete skips the restrict FK; its comment says that table is gone, yet it exists). `ensureUnitNotInUse` (units.service.ts:121) checks items and production_job_units only, not bom_items.unitId or item_units.unitId .

## 5. Cross-domain links

- production-jobs: snapshot above; `items` FKs from `order_items`, `production_order_items`, `production_jobs` (E255 guard).
- purchasing: `startJob` -> `getShortageItems` (production-jobs.service.ts:876) -> `PurchaseRequestsService.createShortageRequest` (purchase-requests.service.ts:761) using `production_job_issues`; request lines must be SUPPLY (E148, purchase-requests.service.ts:752).
- inventory: balances filter by `items.type` (inventory.service.ts:57, inventory-supplies.service.ts:52, inventory-products.service.ts:81); unit via `items.unitId` (inventory-receipts.write.ts:93).
- outsourcing: `outsourcing-orders.service.ts` and `oqc.query.ts` use `OperationType.OUTSOURCE`; production-execution scopes by `OperationAccessService`.
- item_units conversion: no reader outside `api/item-units` found by grep; schema comment says stock lines snapshot the factor (unverified).

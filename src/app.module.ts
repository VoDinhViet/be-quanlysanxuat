import { AuthenticationGuard } from '@nestjs/authentication';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ServeStaticModule } from '@nestjs/serve-static';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AllConfigType } from './config/config.type.js';
import { getEnvFilePaths } from './config/env-files.js';
import { BomSuppliesModule } from './api/bom-supplies/bom-supplies.module.js';
import { BomOperationsModule } from './api/bom-operations/bom-operations.module.js';
import { BomsModule } from './api/boms/boms.module.js';
import { PermissionsGuard } from './api/auth/guards/permissions.guard.js';
import { RolesModule } from './api/roles/roles.module.js';
import { SupplierGroupsModule } from './api/supplier-groups/supplier-groups.module.js';
import { SuppliersModule } from './api/suppliers/suppliers.module.js';
import appConfig from './config/app.config.js';
import mcpConfig from './config/mcp.config.js';
import uploadConfig from './config/upload.config.js';
import { McpModule } from './api/mcp/mcp.module.js';
import authConfig from './api/auth/config/auth.config.js';
import databaseConfig from './database/config/database.config.js';
import redisConfig from './redis/redis.config.js';
import { DatabaseModule } from './database/database.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';
import { AuthModule } from './api/auth/auth.module.js';
import { CustomerGroupsModule } from './api/customer-groups/customer-groups.module.js';
import { CustomersModule } from './api/customers/customers.module.js';
import { CountriesModule } from './api/countries/countries.module.js';
import { DepartmentsModule } from './api/departments/departments.module.js';
import { FilesModule } from './api/files/files.module.js';
import { HealthModule } from './api/health/health.module.js';
import { InventoryModule } from './api/inventory/inventory.module.js';
import { InventoryAdjustmentsModule } from './api/inventory-adjustments/inventory-adjustments.module.js';
import { InventoryIssuesModule } from './api/inventory-issues/inventory-issues.module.js';
import { InventorySuppliesModule } from './api/inventory-supplies/inventory-supplies.module.js';
import { InventoryProductsModule } from './api/inventory-products/inventory-products.module.js';
import { InventoryReceiptsModule } from './api/inventory-receipts/inventory-receipts.module.js';
import { InventoryRequisitionsModule } from './api/inventory-requisitions/inventory-requisitions.module.js';
import { IqcModule } from './api/iqc/iqc.module.js';
import { ItemCategoriesModule } from './api/item-categories/item-categories.module.js';
import { ItemUnitsModule } from './api/item-units/item-units.module.js';
import { ItemsModule } from './api/items/items.module.js';
import { OperationsModule } from './api/operations/operations.module.js';
import { NcrsModule } from './api/ncrs/ncrs.module.js';
import { OqcModule } from './api/oqc/oqc.module.js';
import { OrdersModule } from './api/orders/orders.module.js';
import { OutboundOrdersModule } from './api/outbound-orders/outbound-orders.module.js';
import { OutsourcingOrdersModule } from './api/outsourcing-orders/outsourcing-orders.module.js';
import { OutsourcingReceiptsModule } from './api/outsourcing-receipts/outsourcing-receipts.module.js';
import { PaymentRequestsModule } from './api/payment-requests/payment-requests.module.js';
import { PositionsModule } from './api/positions/positions.module.js';
import { ProductionExecutionModule } from './api/production-execution/production-execution.module.js';
import { ProductionJobsModule } from './api/production-jobs/production-jobs.module.js';
import { ProductionOrdersModule } from './api/production-orders/production-orders.module.js';
import { PurchaseLedgerModule } from './api/purchase-ledger/purchase-ledger.module.js';
import { PurchaseNotesModule } from './api/purchase-notes/purchase-notes.module.js';
import { PurchaseOrdersModule } from './api/purchase-orders/purchase-orders.module.js';
import { PurchaseQuotationsModule } from './api/purchase-quotations/purchase-quotations.module.js';
import { PurchaseRequestsModule } from './api/purchase-requests/purchase-requests.module.js';
import { ReportsModule } from './api/reports/reports.module.js';
import { RoutingsModule } from './api/routings/routings.module.js';
import { SupplierReturnsModule } from './api/supplier-returns/supplier-returns.module.js';
import { TracesModule } from './api/traces/traces.module.js';
import { UnitsModule } from './api/units/units.module.js';
import { UsersModule } from './api/users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: getEnvFilePaths(),
      load: [
        appConfig,
        authConfig,
        databaseConfig,
        redisConfig,
        uploadConfig,
        mcpConfig,
      ],
      isGlobal: true,
    }),

    // File bytes served straight off disk at the domain root (storage key IS the path, e.g.
    // `/2026/07/20/<uuid>.png`) — no auth, no signing, permanent public link.
    // Never collides with a controller route: storage keys
    // are always `<year>/<month>/<day>/<uuid>.<ext>`, nothing under `api`/`health`/`/` looks like
    // that. `index`/`fallthrough` off: express's own miss-handler writes straight to `res` (skips
    // `GlobalExceptionFilter`) and leaked the absolute disk path in its raw `ENOENT` message.
    ServeStaticModule.forRootAsync({
      useFactory: (configService: ConfigService<AllConfigType>) => [
        {
          rootPath: configService.getOrThrow('upload.dir', { infer: true }),
          serveStaticOptions: { index: false, fallthrough: false },
        },
      ],
      inject: [ConfigService],
    }),

    // Drives FilesCleanupService. In-memory timers, so this only ticks when the app runs as a
    // long-lived process (`main.ts`'s `instance.listen`), not under the serverless handler export.
    ScheduleModule.forRoot(),

    DatabaseModule,
    RedisModule,
    StorageModule,
    AuthModule,
    UsersModule,
    CustomersModule,
    CustomerGroupsModule,
    CountriesModule,
    UnitsModule,
    ItemCategoriesModule,
    ItemsModule,
    ItemUnitsModule,
    BomsModule,
    BomOperationsModule,
    BomSuppliesModule,
    RoutingsModule,
    OperationsModule,
    DepartmentsModule,
    FilesModule,
    PositionsModule,
    HealthModule,
    RolesModule,
    SuppliersModule,
    SupplierGroupsModule,
    InventoryModule,
    InventoryProductsModule,
    InventorySuppliesModule,
    InventoryReceiptsModule,
    InventoryIssuesModule,
    InventoryAdjustmentsModule,
    InventoryRequisitionsModule,
    SupplierReturnsModule,
    OutsourcingOrdersModule,
    OutsourcingReceiptsModule,
    OutboundOrdersModule,
    IqcModule,
    OqcModule,
    NcrsModule,
    ProductionExecutionModule,
    ProductionJobsModule,
    ProductionOrdersModule,
    OrdersModule,
    PurchaseRequestsModule,
    PurchaseLedgerModule,
    PurchaseQuotationsModule,
    PurchaseOrdersModule,
    PurchaseNotesModule,
    PaymentRequestsModule,
    ReportsModule,
    TracesModule,
    McpModule,
  ],

  controllers: [AppController],
  providers: [
    AppService,
    // Mặc định mọi route phải đăng nhập (`AuthenticationGuard`) rồi mới kiểm quyền
    // (`PermissionsGuard`); `@Public()` mở route. Đăng ký tay tại đây (`globalGuard: false` ở
    // `AuthModule`) để xác thực luôn chạy trước phân quyền, không phụ thuộc thứ tự quét module.
    { provide: APP_GUARD, useExisting: AuthenticationGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}

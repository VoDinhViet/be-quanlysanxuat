import { AuthenticationGuard } from '@nestjs/authentication';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ServeStaticModule } from '@nestjs/serve-static';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AllConfigType } from './config/config.type';
import { getEnvFilePaths } from './config/env-files';
import { BomSuppliesModule } from './api/bom-supplies/bom-supplies.module';
import { BomOperationsModule } from './api/bom-operations/bom-operations.module';
import { BomsModule } from './api/boms/boms.module';
import { PermissionsGuard } from './api/auth/guards/permissions.guard';
import { RolesModule } from './api/roles/roles.module';
import { SupplierGroupsModule } from './api/supplier-groups/supplier-groups.module';
import { SuppliersModule } from './api/suppliers/suppliers.module';
import appConfig from './config/app.config';
import mcpConfig from './config/mcp.config';
import uploadConfig from './config/upload.config';
import { McpModule } from './api/mcp/mcp.module';
import authConfig from './api/auth/config/auth.config';
import databaseConfig from './database/config/database.config';
import redisConfig from './redis/redis.config';
import { DatabaseModule } from './database/database.module';
import { RedisModule } from './redis/redis.module';
import { StorageModule } from './storage/storage.module';
import { AuthModule } from './api/auth/auth.module';
import { CustomerGroupsModule } from './api/customer-groups/customer-groups.module';
import { CustomersModule } from './api/customers/customers.module';
import { CountriesModule } from './api/countries/countries.module';
import { DepartmentsModule } from './api/departments/departments.module';
import { FilesModule } from './api/files/files.module';
import { HealthModule } from './api/health/health.module';
import { InventoryModule } from './api/inventory/inventory.module';
import { InventoryAdjustmentsModule } from './api/inventory-adjustments/inventory-adjustments.module';
import { InventoryIssuesModule } from './api/inventory-issues/inventory-issues.module';
import { InventorySuppliesModule } from './api/inventory-supplies/inventory-supplies.module';
import { InventoryProductsModule } from './api/inventory-products/inventory-products.module';
import { InventoryReceiptsModule } from './api/inventory-receipts/inventory-receipts.module';
import { InventoryRequisitionsModule } from './api/inventory-requisitions/inventory-requisitions.module';
import { IqcModule } from './api/iqc/iqc.module';
import { ItemCategoriesModule } from './api/item-categories/item-categories.module';
import { ItemUnitsModule } from './api/item-units/item-units.module';
import { ItemsModule } from './api/items/items.module';
import { OperationsModule } from './api/operations/operations.module';
import { NcrsModule } from './api/ncrs/ncrs.module';
import { OqcModule } from './api/oqc/oqc.module';
import { OrdersModule } from './api/orders/orders.module';
import { OutboundOrdersModule } from './api/outbound-orders/outbound-orders.module';
import { OutsourcingOrdersModule } from './api/outsourcing-orders/outsourcing-orders.module';
import { OutsourcingReceiptsModule } from './api/outsourcing-receipts/outsourcing-receipts.module';
import { PaymentRequestsModule } from './api/payment-requests/payment-requests.module';
import { PositionsModule } from './api/positions/positions.module';
import { ProductionExecutionModule } from './api/production-execution/production-execution.module';
import { ProductionJobsModule } from './api/production-jobs/production-jobs.module';
import { ProductionOrdersModule } from './api/production-orders/production-orders.module';
import { PurchaseLedgerModule } from './api/purchase-ledger/purchase-ledger.module';
import { PurchaseNotesModule } from './api/purchase-notes/purchase-notes.module';
import { PurchaseOrdersModule } from './api/purchase-orders/purchase-orders.module';
import { PurchaseQuotationsModule } from './api/purchase-quotations/purchase-quotations.module';
import { PurchaseRequestsModule } from './api/purchase-requests/purchase-requests.module';
import { ReportsModule } from './api/reports/reports.module';
import { RoutingsModule } from './api/routings/routings.module';
import { SupplierReturnsModule } from './api/supplier-returns/supplier-returns.module';
import { TracesModule } from './api/traces/traces.module';
import { UnitsModule } from './api/units/units.module';
import { UsersModule } from './api/users/users.module';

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

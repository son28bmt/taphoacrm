-- AlterTable
ALTER TABLE `StockMovement` MODIFY `type` ENUM('OPENING', 'RECEIPT', 'HOLD', 'RELEASE', 'EXPIRE', 'ISSUE', 'RETURN_SELLABLE', 'RETURN_QUARANTINE', 'ADJUST_IN', 'ADJUST_OUT', 'QUARANTINE_RELEASE', 'QUARANTINE_DISPOSE', 'TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_RETURN', 'FIELD_ISSUE', 'FIELD_RETURN') NOT NULL;

-- AlterTable
ALTER TABLE `OperationsAccess` MODIFY `role` ENUM('SALES', 'MANAGER', 'ACCOUNTANT', 'WAREHOUSE', 'DISPATCHER', 'DRIVER', 'PRICE_APPROVER', 'FIELD_SALES') NOT NULL;

-- CreateTable
CREATE TABLE `SaleRouteAssignment` (
    `id` CHAR(36) NOT NULL,
    `saleId` CHAR(36) NOT NULL,
    `routeId` CHAR(36) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `SaleRouteAssignment_saleId_routeId_key`(`saleId`, `routeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `SaleVisit` (
    `id` CHAR(36) NOT NULL,
    `assignmentId` CHAR(36) NOT NULL,
    `customerId` CHAR(36) NOT NULL,
    `customerName` VARCHAR(120) NOT NULL,
    `outcome` ENUM('VISITED', 'INTERESTED', 'ORDERED', 'UNAVAILABLE') NOT NULL,
    `note` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SaleVisit_assignmentId_createdAt_idx`(`assignmentId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `SaleHandover` (
    `id` CHAR(36) NOT NULL,
    `warehouseId` CHAR(36) NOT NULL,
    `saleId` CHAR(36) NOT NULL,
    `teamId` CHAR(36) NOT NULL,
    `createdById` CHAR(36) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `approvedAt` DATETIME(3) NULL,
    `settledAt` DATETIME(3) NULL,
    `endsOn` DATE NOT NULL,
    `status` ENUM('PENDING', 'ACTIVE', 'SETTLED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `revision` INTEGER NOT NULL DEFAULT 0,
    `reference` VARCHAR(120) NOT NULL,
    `targetRevenue` DECIMAL(16, 0) NOT NULL,
    `received` DECIMAL(16, 0) NULL,
    `expected` DECIMAL(16, 0) NULL,
    `settlementRef` VARCHAR(120) NULL,
    `resolution` VARCHAR(300) NULL,

    INDEX `SaleHandover_warehouseId_status_endsOn_idx`(`warehouseId`, `status`, `endsOn`),
    INDEX `SaleHandover_saleId_status_idx`(`saleId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `SaleHandoverLine` (
    `id` CHAR(36) NOT NULL,
    `handoverId` CHAR(36) NOT NULL,
    `skuId` CHAR(36) NOT NULL,
    `unit` ENUM('THUNG', 'LOC', 'BAO', 'HOP', 'GOI', 'CHAI', 'CAI', 'KG') NOT NULL,
    `factor` DECIMAL(12, 3) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `available` INTEGER NOT NULL,
    `unitCharge` DECIMAL(16, 0) NOT NULL,
    `floorPrice` DECIMAL(16, 0) NOT NULL,
    `baseCost` DECIMAL(16, 2) NULL,
    `returned` INTEGER NOT NULL DEFAULT 0,
    `missing` INTEGER NOT NULL DEFAULT 0,

    INDEX `SaleHandoverLine_skuId_idx`(`skuId`),
    UNIQUE INDEX `SaleHandoverLine_handoverId_skuId_key`(`handoverId`, `skuId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `FieldSale` (
    `id` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `handoverId` CHAR(36) NOT NULL,
    `customerName` VARCHAR(120) NOT NULL,
    `reference` VARCHAR(120) NOT NULL,
    `total` DECIMAL(16, 0) NOT NULL,
    `status` ENUM('PENDING_PRICE', 'APPROVED_PRICE', 'POSTED', 'REJECTED') NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `postedAt` DATETIME(3) NULL,
    `note` VARCHAR(300) NULL,

    UNIQUE INDEX `FieldSale_requestKey_key`(`requestKey`),
    INDEX `FieldSale_handoverId_status_idx`(`handoverId`, `status`),
    INDEX `FieldSale_postedAt_idx`(`postedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `FieldSaleLine` (
    `saleId` CHAR(36) NOT NULL,
    `lotLineId` CHAR(36) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unitPrice` DECIMAL(16, 0) NOT NULL,
    `discount` DECIMAL(5, 2) NOT NULL,
    `amount` DECIMAL(16, 0) NOT NULL,

    INDEX `FieldSaleLine_lotLineId_idx`(`lotLineId`),
    PRIMARY KEY (`saleId`, `lotLineId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- AddForeignKey
ALTER TABLE `SaleRouteAssignment` ADD CONSTRAINT `SaleRouteAssignment_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleRouteAssignment` ADD CONSTRAINT `SaleRouteAssignment_routeId_fkey` FOREIGN KEY (`routeId`) REFERENCES `DeliveryRoute`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleVisit` ADD CONSTRAINT `SaleVisit_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `SaleRouteAssignment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleHandover` ADD CONSTRAINT `SaleHandover_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleHandover` ADD CONSTRAINT `SaleHandover_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleHandover` ADD CONSTRAINT `SaleHandover_teamId_fkey` FOREIGN KEY (`teamId`) REFERENCES `SalesTeam`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleHandoverLine` ADD CONSTRAINT `SaleHandoverLine_handoverId_fkey` FOREIGN KEY (`handoverId`) REFERENCES `SaleHandover`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SaleHandoverLine` ADD CONSTRAINT `SaleHandoverLine_skuId_fkey` FOREIGN KEY (`skuId`) REFERENCES `InventorySku`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FieldSale` ADD CONSTRAINT `FieldSale_handoverId_fkey` FOREIGN KEY (`handoverId`) REFERENCES `SaleHandover`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FieldSaleLine` ADD CONSTRAINT `FieldSaleLine_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `FieldSale`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `FieldSaleLine` ADD CONSTRAINT `FieldSaleLine_lotLineId_fkey` FOREIGN KEY (`lotLineId`) REFERENCES `SaleHandoverLine`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

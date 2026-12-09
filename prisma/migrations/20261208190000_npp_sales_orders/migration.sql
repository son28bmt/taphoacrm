-- CreateTable
CREATE TABLE `SalesOrder` (
    `id` CHAR(36) NOT NULL,
    `sourceId` CHAR(36) NOT NULL,
    `quoteId` CHAR(36) NOT NULL,
    `branchId` CHAR(36) NOT NULL,
    `warehouseId` CHAR(36) NOT NULL,
    `teamId` CHAR(36) NOT NULL,
    `ownerId` CHAR(36) NOT NULL,
    `deliveryPointId` CHAR(36) NOT NULL,
    `destination` JSON NOT NULL,
    `deliveryOn` DATE NOT NULL,
    `payment` ENUM('COD', 'PREPAID', 'CREDIT') NOT NULL,
    `status` ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'RETURNED') NOT NULL DEFAULT 'DRAFT',
    `total` DECIMAL(16, 0) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `SalesOrder_sourceId_key`(`sourceId`),
    INDEX `SalesOrder_branchId_status_idx`(`branchId`, `status`),
    INDEX `SalesOrder_ownerId_createdAt_idx`(`ownerId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `SalesOrderLine` (
    `id` CHAR(36) NOT NULL,
    `orderId` CHAR(36) NOT NULL,
    `skuId` CHAR(36) NOT NULL,
    `skuCode` VARCHAR(80) NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unit` ENUM('THUNG', 'LOC', 'BAO', 'HOP', 'GOI', 'CHAI', 'CAI', 'KG') NOT NULL,
    `baseUnit` ENUM('THUNG', 'LOC', 'BAO', 'HOP', 'GOI', 'CHAI', 'CAI', 'KG') NOT NULL,
    `factor` DECIMAL(12, 3) NOT NULL,
    `baseQuantity` DECIMAL(18, 3) NOT NULL,
    `unitPrice` DECIMAL(16, 0) NOT NULL,
    `position` INTEGER NOT NULL,

    UNIQUE INDEX `SalesOrderLine_orderId_position_key`(`orderId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- AddForeignKey
ALTER TABLE `SalesOrder` ADD CONSTRAINT `SalesOrder_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `Request`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesOrder` ADD CONSTRAINT `SalesOrder_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `QuoteVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesOrder` ADD CONSTRAINT `SalesOrder_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesOrder` ADD CONSTRAINT `SalesOrder_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesOrder` ADD CONSTRAINT `SalesOrder_teamId_fkey` FOREIGN KEY (`teamId`) REFERENCES `SalesTeam`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesOrder` ADD CONSTRAINT `SalesOrder_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesOrder` ADD CONSTRAINT `SalesOrder_deliveryPointId_fkey` FOREIGN KEY (`deliveryPointId`) REFERENCES `CustomerDeliveryPoint`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesOrderLine` ADD CONSTRAINT `SalesOrderLine_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `SalesOrder`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesOrderLine` ADD CONSTRAINT `SalesOrderLine_skuId_fkey` FOREIGN KEY (`skuId`) REFERENCES `InventorySku`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

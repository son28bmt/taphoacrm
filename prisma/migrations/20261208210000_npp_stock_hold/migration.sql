-- AlterTable
ALTER TABLE `SalesOrder` ADD COLUMN `holdStatus` ENUM('NONE', 'HELD') NOT NULL DEFAULT 'NONE';

-- CreateTable
CREATE TABLE `StockBalance` (
    `warehouseId` CHAR(36) NOT NULL,
    `skuId` CHAR(36) NOT NULL,
    `onHand` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `held` DECIMAL(18, 3) NOT NULL DEFAULT 0,

    PRIMARY KEY (`warehouseId`, `skuId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `StockMovement` (
    `id` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NULL,
    `warehouseId` CHAR(36) NOT NULL,
    `skuId` CHAR(36) NOT NULL,
    `orderId` CHAR(36) NULL,
    `actorId` CHAR(36) NOT NULL,
    `type` ENUM('OPENING', 'RECEIPT', 'HOLD', 'RELEASE') NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,
    `reason` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `StockMovement_requestKey_key`(`requestKey`),
    INDEX `StockMovement_warehouseId_createdAt_idx`(`warehouseId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- AddForeignKey
ALTER TABLE `StockBalance` ADD CONSTRAINT `StockBalance_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockBalance` ADD CONSTRAINT `StockBalance_skuId_fkey` FOREIGN KEY (`skuId`) REFERENCES `InventorySku`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_skuId_fkey` FOREIGN KEY (`skuId`) REFERENCES `InventorySku`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `SalesOrder`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

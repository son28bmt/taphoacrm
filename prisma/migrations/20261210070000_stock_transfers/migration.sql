-- AlterTable
ALTER TABLE `StockMovement` ADD COLUMN `transferId` CHAR(36) NULL,
    MODIFY `type` ENUM('OPENING', 'RECEIPT', 'HOLD', 'RELEASE', 'EXPIRE', 'ISSUE', 'RETURN_SELLABLE', 'RETURN_QUARANTINE', 'ADJUST_IN', 'ADJUST_OUT', 'QUARANTINE_RELEASE', 'QUARANTINE_DISPOSE', 'TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_RETURN') NOT NULL;

-- CreateTable
CREATE TABLE `StockTransfer` (
    `id` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `sourceId` CHAR(36) NOT NULL,
    `destinationId` CHAR(36) NOT NULL,
    `actorId` CHAR(36) NOT NULL,
    `status` ENUM('PREPARING', 'SENT', 'RECEIVED', 'DISCREPANCY', 'RECONCILED', 'CANCELLED') NOT NULL DEFAULT 'PREPARING',
    `revision` INTEGER NOT NULL DEFAULT 0,
    `reference` VARCHAR(120) NOT NULL,
    `receiptNote` VARCHAR(300) NULL,
    `resolution` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sentAt` DATETIME(3) NULL,
    `receivedAt` DATETIME(3) NULL,
    `reconciledAt` DATETIME(3) NULL,

    UNIQUE INDEX `StockTransfer_requestKey_key`(`requestKey`),
    INDEX `StockTransfer_sourceId_status_createdAt_idx`(`sourceId`, `status`, `createdAt`),
    INDEX `StockTransfer_destinationId_status_createdAt_idx`(`destinationId`, `status`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `StockTransferLine` (
    `transferId` CHAR(36) NOT NULL,
    `skuId` CHAR(36) NOT NULL,
    `code` VARCHAR(80) NOT NULL,
    `name` VARCHAR(180) NOT NULL,
    `baseUnit` ENUM('THUNG', 'LOC', 'BAO', 'HOP', 'GOI', 'CHAI', 'CAI', 'KG') NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,
    `received` DECIMAL(18, 3) NULL,
    `returned` DECIMAL(18, 3) NULL,

    INDEX `StockTransferLine_skuId_idx`(`skuId`),
    PRIMARY KEY (`transferId`, `skuId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateIndex
CREATE INDEX `StockMovement_transferId_idx` ON `StockMovement`(`transferId`);

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_transferId_fkey` FOREIGN KEY (`transferId`) REFERENCES `StockTransfer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockTransfer` ADD CONSTRAINT `StockTransfer_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockTransfer` ADD CONSTRAINT `StockTransfer_destinationId_fkey` FOREIGN KEY (`destinationId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockTransfer` ADD CONSTRAINT `StockTransfer_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockTransferLine` ADD CONSTRAINT `StockTransferLine_transferId_fkey` FOREIGN KEY (`transferId`) REFERENCES `StockTransfer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockTransferLine` ADD CONSTRAINT `StockTransferLine_skuId_fkey` FOREIGN KEY (`skuId`) REFERENCES `InventorySku`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

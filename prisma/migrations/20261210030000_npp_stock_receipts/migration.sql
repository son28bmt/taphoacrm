CREATE TABLE `StockReceipt` (
    `id` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `warehouseId` CHAR(36) NOT NULL,
    `actorId` CHAR(36) NOT NULL,
    `type` ENUM('OPENING','RECEIPT') NOT NULL,
    `reason` VARCHAR(300) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    UNIQUE INDEX `StockReceipt_requestKey_key` (`requestKey`),
    CONSTRAINT `StockReceipt_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `StockReceipt_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

ALTER TABLE `StockMovement`
    ADD COLUMN `receiptId` CHAR(36) NULL,
    ADD INDEX `StockMovement_receiptId_idx` (`receiptId`),
    ADD CONSTRAINT `StockMovement_receiptId_fkey` FOREIGN KEY (`receiptId`) REFERENCES `StockReceipt`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

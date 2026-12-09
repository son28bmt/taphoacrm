CREATE TABLE `StockWorksheet` (
    `id` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `warehouseId` CHAR(36) NOT NULL,
    `actorId` CHAR(36) NOT NULL,
    `postedById` CHAR(36) NULL,
    `kind` ENUM('COUNT','ADJUST') NOT NULL,
    `reason` VARCHAR(300) NOT NULL,
    `lines` JSON NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `postedAt` DATETIME(3) NULL,
    UNIQUE INDEX `StockWorksheet_requestKey_key` (`requestKey`),
    INDEX `StockWorksheet_warehouseId_kind_createdAt_idx` (`warehouseId`, `kind`, `createdAt`),
    PRIMARY KEY (`id`),
    CONSTRAINT `StockWorksheet_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `StockWorksheet_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `StockWorksheet_postedById_fkey` FOREIGN KEY (`postedById`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

ALTER TABLE `StockMovement` ADD COLUMN `worksheetId` CHAR(36) NULL,
    ADD INDEX `StockMovement_worksheetId_idx` (`worksheetId`),
    ADD CONSTRAINT `StockMovement_worksheetId_fkey` FOREIGN KEY (`worksheetId`) REFERENCES `StockWorksheet` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


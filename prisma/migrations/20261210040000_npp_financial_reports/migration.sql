CREATE TABLE `SkuStandardCost` (
    `skuId` CHAR(36) NOT NULL,
    `baseCost` DECIMAL(16, 2) NOT NULL,
    PRIMARY KEY (`skuId`),
    CONSTRAINT `SkuStandardCost_skuId_fkey` FOREIGN KEY (`skuId`) REFERENCES `InventorySku`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

ALTER TABLE `DeliveryConfirmationLine` ADD COLUMN `baseCost` DECIMAL(16, 2) NULL;
CREATE INDEX `DeliveryConfirmation_createdAt_idx` ON `DeliveryConfirmation`(`createdAt`);

CREATE TABLE `OperatingExpense` (
    `id` CHAR(36) NOT NULL,
    `branchId` CHAR(36) NOT NULL,
    `actorId` CHAR(36) NOT NULL,
    `bookedOn` DATE NOT NULL,
    `category` ENUM('TRANSPORT','WAREHOUSE','PAYROLL','OTHER') NOT NULL,
    `amount` DECIMAL(16, 0) NOT NULL,
    `reference` VARCHAR(120) NOT NULL,
    `note` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `voidedAt` DATETIME(3) NULL,
    `voidedById` CHAR(36) NULL,
    `voidReason` VARCHAR(300) NULL,
    PRIMARY KEY (`id`),
    UNIQUE INDEX `OperatingExpense_branchId_reference_key` (`branchId`, `reference`),
    INDEX `OperatingExpense_branchId_bookedOn_idx` (`branchId`, `bookedOn`),
    CONSTRAINT `OperatingExpense_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `OperatingExpense_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `OperatingExpense_voidedById_fkey` FOREIGN KEY (`voidedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

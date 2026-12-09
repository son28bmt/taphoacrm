-- AlterTable
ALTER TABLE `DeliveryConfirmationLine` ADD COLUMN `received` DECIMAL(18, 3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `StockBalance` ADD COLUMN `quarantined` DECIMAL(18, 3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `StockMovement` ADD COLUMN `returnId` CHAR(36) NULL,
    MODIFY `type` ENUM('OPENING', 'RECEIPT', 'HOLD', 'RELEASE', 'ISSUE', 'RETURN_SELLABLE', 'RETURN_QUARANTINE') NOT NULL;

-- CreateTable
CREATE TABLE `StockReturn` (
    `id` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `confirmationId` CHAR(36) NOT NULL,
    `actorId` CHAR(36) NOT NULL,
    `reference` VARCHAR(120) NOT NULL,
    `lines` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `StockReturn_requestKey_key`(`requestKey`),
    INDEX `StockReturn_confirmationId_createdAt_idx`(`confirmationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `TripSettlement` (
    `id` CHAR(36) NOT NULL,
    `tripId` CHAR(36) NOT NULL,
    `accountantId` CHAR(36) NOT NULL,
    `expected` DECIMAL(22, 0) NOT NULL,
    `declared` DECIMAL(22, 0) NOT NULL,
    `received` DECIMAL(22, 0) NOT NULL,
    `status` ENUM('MATCHED', 'DISPUTED', 'RESOLVED') NOT NULL,
    `note` VARCHAR(300) NULL,
    `resolvedById` CHAR(36) NULL,
    `resolution` VARCHAR(300) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TripSettlement_tripId_key`(`tripId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- AddForeignKey
ALTER TABLE `StockReturn` ADD CONSTRAINT `StockReturn_confirmationId_fkey` FOREIGN KEY (`confirmationId`) REFERENCES `DeliveryConfirmation`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockReturn` ADD CONSTRAINT `StockReturn_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TripSettlement` ADD CONSTRAINT `TripSettlement_tripId_fkey` FOREIGN KEY (`tripId`) REFERENCES `DeliveryTrip`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TripSettlement` ADD CONSTRAINT `TripSettlement_accountantId_fkey` FOREIGN KEY (`accountantId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TripSettlement` ADD CONSTRAINT `TripSettlement_resolvedById_fkey` FOREIGN KEY (`resolvedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `StockReturn`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE `DeliveryConfirmation` (
    `id` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `stopId` CHAR(36) NOT NULL,
    `driverId` CHAR(36) NOT NULL,
    `outcome` ENUM('DELIVERED', 'PARTIAL', 'FAILED') NOT NULL,
    `declaredCod` DECIMAL(16, 0) NOT NULL,
    `reason` VARCHAR(300) NULL,
    `reference` VARCHAR(120) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `DeliveryConfirmation_requestKey_key`(`requestKey`),
    UNIQUE INDEX `DeliveryConfirmation_stopId_key`(`stopId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `DeliveryConfirmationLine` (
    `confirmationId` CHAR(36) NOT NULL,
    `orderLineId` CHAR(36) NOT NULL,
    `delivered` DECIMAL(18, 3) NOT NULL,
    `pendingReturn` DECIMAL(18, 3) NOT NULL,

    PRIMARY KEY (`confirmationId`, `orderLineId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- AddForeignKey
ALTER TABLE `DeliveryConfirmation` ADD CONSTRAINT `DeliveryConfirmation_stopId_fkey` FOREIGN KEY (`stopId`) REFERENCES `DeliveryStop`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryConfirmation` ADD CONSTRAINT `DeliveryConfirmation_driverId_fkey` FOREIGN KEY (`driverId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryConfirmationLine` ADD CONSTRAINT `DeliveryConfirmationLine_confirmationId_fkey` FOREIGN KEY (`confirmationId`) REFERENCES `DeliveryConfirmation`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryConfirmationLine` ADD CONSTRAINT `DeliveryConfirmationLine_orderLineId_fkey` FOREIGN KEY (`orderLineId`) REFERENCES `SalesOrderLine`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

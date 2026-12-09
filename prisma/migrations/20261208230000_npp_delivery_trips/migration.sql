-- AlterTable
ALTER TABLE `SalesOrderLine` ADD COLUMN `allocatedQuantity` DECIMAL(18, 3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `StockIssue` ADD COLUMN `stopId` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `DeliveryVehicle` (
    `id` CHAR(36) NOT NULL,
    `plate` VARCHAR(20) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `branchId` CHAR(36) NOT NULL,

    UNIQUE INDEX `DeliveryVehicle_plate_key`(`plate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `DeliveryTrip` (
    `id` CHAR(36) NOT NULL,
    `warehouseId` CHAR(36) NOT NULL,
    `vehicleId` CHAR(36) NOT NULL,
    `driverId` CHAR(36) NOT NULL,
    `day` DATE NOT NULL,
    `shift` ENUM('AM', 'PM') NOT NULL,
    `routeName` VARCHAR(120) NOT NULL,
    `status` ENUM('DRAFT', 'READY', 'HANDED_OFF') NOT NULL DEFAULT 'DRAFT',
    `revision` INTEGER NOT NULL DEFAULT 0,

    INDEX `DeliveryTrip_warehouseId_day_idx`(`warehouseId`, `day`),
    UNIQUE INDEX `DeliveryTrip_vehicleId_day_shift_key`(`vehicleId`, `day`, `shift`),
    UNIQUE INDEX `DeliveryTrip_driverId_day_shift_key`(`driverId`, `day`, `shift`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `DeliveryStop` (
    `id` CHAR(36) NOT NULL,
    `tripId` CHAR(36) NOT NULL,
    `orderId` CHAR(36) NOT NULL,
    `position` INTEGER NOT NULL,

    UNIQUE INDEX `DeliveryStop_tripId_position_key`(`tripId`, `position`),
    UNIQUE INDEX `DeliveryStop_tripId_orderId_key`(`tripId`, `orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `DeliveryStopLine` (
    `stopId` CHAR(36) NOT NULL,
    `orderLineId` CHAR(36) NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,
    `issued` DECIMAL(18, 3) NOT NULL DEFAULT 0,

    PRIMARY KEY (`stopId`, `orderLineId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- AddForeignKey
ALTER TABLE `DeliveryVehicle` ADD CONSTRAINT `DeliveryVehicle_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryTrip` ADD CONSTRAINT `DeliveryTrip_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryTrip` ADD CONSTRAINT `DeliveryTrip_vehicleId_fkey` FOREIGN KEY (`vehicleId`) REFERENCES `DeliveryVehicle`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryTrip` ADD CONSTRAINT `DeliveryTrip_driverId_fkey` FOREIGN KEY (`driverId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryStop` ADD CONSTRAINT `DeliveryStop_tripId_fkey` FOREIGN KEY (`tripId`) REFERENCES `DeliveryTrip`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryStop` ADD CONSTRAINT `DeliveryStop_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `SalesOrder`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryStopLine` ADD CONSTRAINT `DeliveryStopLine_stopId_fkey` FOREIGN KEY (`stopId`) REFERENCES `DeliveryStop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeliveryStopLine` ADD CONSTRAINT `DeliveryStopLine_orderLineId_fkey` FOREIGN KEY (`orderLineId`) REFERENCES `SalesOrderLine`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockIssue` ADD CONSTRAINT `StockIssue_stopId_fkey` FOREIGN KEY (`stopId`) REFERENCES `DeliveryStop`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

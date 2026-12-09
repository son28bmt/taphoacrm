-- CreateTable
CREATE TABLE `Branch` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(30) NOT NULL,
    `name` VARCHAR(120) NOT NULL,

    UNIQUE INDEX `Branch_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `Warehouse` (
    `id` CHAR(36) NOT NULL,
    `branchId` CHAR(36) NOT NULL,
    `code` VARCHAR(30) NOT NULL,
    `name` VARCHAR(120) NOT NULL,

    UNIQUE INDEX `Warehouse_branchId_code_key`(`branchId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `SalesTeam` (
    `id` CHAR(36) NOT NULL,
    `branchId` CHAR(36) NOT NULL,
    `code` VARCHAR(30) NOT NULL,
    `name` VARCHAR(120) NOT NULL,

    UNIQUE INDEX `SalesTeam_branchId_code_key`(`branchId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `OperationsAccess` (
    `id` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `role` ENUM('SALES', 'MANAGER', 'ACCOUNTANT', 'WAREHOUSE', 'DISPATCHER', 'DRIVER') NOT NULL,
    `branchId` CHAR(36) NOT NULL,
    `warehouseId` CHAR(36) NULL,
    `teamId` CHAR(36) NULL,
    `scopeKey` CHAR(36) NOT NULL,

    UNIQUE INDEX `OperationsAccess_userId_role_branchId_scopeKey_key`(`userId`, `role`, `branchId`, `scopeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `CustomerDeliveryPoint` (
    `id` CHAR(36) NOT NULL,
    `customerId` CHAR(36) NOT NULL,
    `branchId` CHAR(36) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `address` VARCHAR(400) NOT NULL,
    `contactName` VARCHAR(120) NOT NULL,
    `phone` VARCHAR(16) NOT NULL,
    `window` VARCHAR(120) NULL,

    INDEX `CustomerDeliveryPoint_customerId_branchId_idx`(`customerId`, `branchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `InventorySku` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(80) NOT NULL,
    `name` VARCHAR(180) NOT NULL,
    `baseUnit` ENUM('THUNG', 'LOC', 'BAO', 'HOP', 'GOI', 'CHAI', 'CAI', 'KG') NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `contentId` CHAR(36) NULL,

    UNIQUE INDEX `InventorySku_code_key`(`code`),
    UNIQUE INDEX `InventorySku_contentId_key`(`contentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `InventorySkuUnit` (
    `skuId` CHAR(36) NOT NULL,
    `unit` ENUM('THUNG', 'LOC', 'BAO', 'HOP', 'GOI', 'CHAI', 'CAI', 'KG') NOT NULL,
    `factor` DECIMAL(12, 3) NOT NULL,

    PRIMARY KEY (`skuId`, `unit`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- AddForeignKey
ALTER TABLE `Warehouse` ADD CONSTRAINT `Warehouse_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalesTeam` ADD CONSTRAINT `SalesTeam_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OperationsAccess` ADD CONSTRAINT `OperationsAccess_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OperationsAccess` ADD CONSTRAINT `OperationsAccess_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OperationsAccess` ADD CONSTRAINT `OperationsAccess_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OperationsAccess` ADD CONSTRAINT `OperationsAccess_teamId_fkey` FOREIGN KEY (`teamId`) REFERENCES `SalesTeam`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CustomerDeliveryPoint` ADD CONSTRAINT `CustomerDeliveryPoint_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CustomerDeliveryPoint` ADD CONSTRAINT `CustomerDeliveryPoint_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InventorySku` ADD CONSTRAINT `InventorySku_contentId_fkey` FOREIGN KEY (`contentId`) REFERENCES `Content`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InventorySkuUnit` ADD CONSTRAINT `InventorySkuUnit_skuId_fkey` FOREIGN KEY (`skuId`) REFERENCES `InventorySku`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

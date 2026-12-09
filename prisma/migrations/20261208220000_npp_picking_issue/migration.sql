-- AlterTable
ALTER TABLE `StockMovement` ADD COLUMN `issueId` CHAR(36) NULL,
    MODIFY `type` ENUM('OPENING', 'RECEIPT', 'HOLD', 'RELEASE', 'ISSUE') NOT NULL;

-- AlterTable
ALTER TABLE `SalesOrder` MODIFY `holdStatus` ENUM('NONE', 'PARTIAL', 'HELD') NOT NULL DEFAULT 'NONE';

-- AlterTable
ALTER TABLE `SalesOrderLine` ADD COLUMN `heldQuantity` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `issuedQuantity` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `pickedQuantity` DECIMAL(18, 3) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `StockIssue` (
    `id` CHAR(36) NOT NULL,
    `requestKey` CHAR(36) NOT NULL,
    `fingerprint` CHAR(64) NOT NULL,
    `orderId` CHAR(36) NOT NULL,
    `actorId` CHAR(36) NOT NULL,
    `reference` VARCHAR(120) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `StockIssue_requestKey_key`(`requestKey`),
    INDEX `StockIssue_orderId_createdAt_idx`(`orderId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- CreateTable
CREATE TABLE `StockIssueLine` (
    `issueId` CHAR(36) NOT NULL,
    `orderLineId` CHAR(36) NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,

    PRIMARY KEY (`issueId`, `orderLineId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_issueId_fkey` FOREIGN KEY (`issueId`) REFERENCES `StockIssue`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockIssue` ADD CONSTRAINT `StockIssue_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `SalesOrder`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockIssue` ADD CONSTRAINT `StockIssue_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockIssueLine` ADD CONSTRAINT `StockIssueLine_issueId_fkey` FOREIGN KEY (`issueId`) REFERENCES `StockIssue`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockIssueLine` ADD CONSTRAINT `StockIssueLine_orderLineId_fkey` FOREIGN KEY (`orderLineId`) REFERENCES `SalesOrderLine`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing holds reserved every line of the order.
UPDATE SalesOrderLine AS line JOIN SalesOrder AS orders ON line.orderId = orders.id
SET line.heldQuantity = line.baseQuantity WHERE orders.holdStatus = 'HELD';

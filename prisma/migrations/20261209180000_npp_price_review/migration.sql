ALTER TABLE `Branch` ADD COLUMN `discountThreshold` DECIMAL(5,2) NULL;
ALTER TABLE `OperationsAccess`
  MODIFY COLUMN `role` ENUM('SALES','MANAGER','ACCOUNTANT','WAREHOUSE','DISPATCHER','DRIVER','PRICE_APPROVER') NOT NULL;

CREATE TABLE `SalesOrderPriceReview` (
  `submissionId` CHAR(36) NOT NULL,
  `threshold` DECIMAL(5,2) NOT NULL,
  `priceGroup` ENUM('STANDARD','RESELLER','DISTRIBUTOR') NOT NULL,
  `exceptions` JSON NOT NULL,
  `approved` BOOLEAN NULL,
  `decidedAt` DATETIME(3) NULL,
  `decidedById` CHAR(36) NULL,
  `reason` VARCHAR(500) NULL,
  PRIMARY KEY (`submissionId`),
  CONSTRAINT `SalesOrderPriceReview_submissionId_fkey` FOREIGN KEY (`submissionId`) REFERENCES `SalesOrderSubmission` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `SalesOrderPriceReview_decidedById_fkey` FOREIGN KEY (`decidedById`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

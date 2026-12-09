ALTER TABLE `Branch` ADD COLUMN `allowPrepaid` BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE `SalesOrderPrepayment` (
  `id` CHAR(36) NOT NULL,
  `submissionId` CHAR(36) NOT NULL,
  `branchId` CHAR(36) NOT NULL,
  `accountantId` CHAR(36) NOT NULL,
  `amount` DECIMAL(16,0) NOT NULL,
  `reference` VARCHAR(120) NOT NULL,
  `confirmedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `reversedAt` DATETIME(3) NULL,
  `reversedById` CHAR(36) NULL,
  `reversalNote` VARCHAR(500) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `SalesOrderPrepayment_submissionId_key` (`submissionId`),
  UNIQUE INDEX `SalesOrderPrepayment_branchId_reference_key` (`branchId`,`reference`),
  CONSTRAINT `SalesOrderPrepayment_submissionId_fkey` FOREIGN KEY (`submissionId`) REFERENCES `SalesOrderSubmission` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `SalesOrderPrepayment_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `SalesOrderPrepayment_accountantId_fkey` FOREIGN KEY (`accountantId`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `SalesOrderPrepayment_reversedById_fkey` FOREIGN KEY (`reversedById`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

ALTER TABLE `SalesOrder`
  MODIFY COLUMN `status` ENUM('DRAFT','SUBMITTED','APPROVED','RETURNED','CANCELLED','REFUND_PENDING') NOT NULL DEFAULT 'DRAFT';
ALTER TABLE `SalesOrderSubmission`
  MODIFY COLUMN `status` ENUM('DRAFT','SUBMITTED','APPROVED','RETURNED','CANCELLED','REFUND_PENDING') NOT NULL DEFAULT 'SUBMITTED';
ALTER TABLE `SalesOrderPrepayment`
  ADD COLUMN `refundRequestedAt` DATETIME(3) NULL,
  ADD COLUMN `refundRequestedById` CHAR(36) NULL,
  ADD COLUMN `refundReason` VARCHAR(500) NULL,
  ADD COLUMN `refundReference` VARCHAR(120) NULL,
  ADD UNIQUE INDEX `SalesOrderPrepayment_branchId_refundReference_key` (`branchId`,`refundReference`),
  ADD CONSTRAINT `SalesOrderPrepayment_refundRequestedById_fkey` FOREIGN KEY (`refundRequestedById`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

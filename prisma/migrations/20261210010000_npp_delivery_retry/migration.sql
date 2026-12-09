ALTER TABLE `SalesOrderLine` ADD COLUMN `retryQuantity` DECIMAL(18,3) NOT NULL DEFAULT 0;
ALTER TABLE `DeliveryConfirmationLine` ADD COLUMN `retryQuantity` DECIMAL(18,3) NOT NULL DEFAULT 0;
ALTER TABLE `DeliveryConfirmation` ADD COLUMN `retryApprovedAt` DATETIME(3) NULL;
ALTER TABLE `DeliveryStop` ADD COLUMN `retryOfId` CHAR(36) NULL,
  ADD CONSTRAINT `DeliveryStop_retryOfId_fkey` FOREIGN KEY (`retryOfId`) REFERENCES `DeliveryConfirmation` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

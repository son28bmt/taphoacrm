ALTER TABLE `SalesOrder`
  ADD COLUMN `customerId` CHAR(36) NULL,
  ADD COLUMN `creationKey` CHAR(36) NULL,
  ADD COLUMN `creationFingerprint` CHAR(64) NULL,
  ADD UNIQUE INDEX `SalesOrder_creationKey_key` (`creationKey`);

UPDATE `SalesOrder` AS orders
JOIN `Request` AS inquiries ON inquiries.id = orders.sourceId
SET orders.customerId = inquiries.customerId;

ALTER TABLE `SalesOrder` DROP FOREIGN KEY `SalesOrder_sourceId_fkey`, DROP FOREIGN KEY `SalesOrder_quoteId_fkey`;

ALTER TABLE `SalesOrder`
  MODIFY COLUMN `customerId` CHAR(36) NOT NULL,
  MODIFY COLUMN `sourceId` CHAR(36) NULL,
  MODIFY COLUMN `quoteId` CHAR(36) NULL,
  ADD CONSTRAINT `SalesOrder_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `SalesOrder_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `Request`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `SalesOrder_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `QuoteVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

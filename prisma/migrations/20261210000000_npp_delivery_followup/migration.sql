CREATE TABLE `DeliveryEvidence` (
  `confirmationId` CHAR(36) NOT NULL, `mime` VARCHAR(40) NOT NULL, `bytes` MEDIUMBLOB NOT NULL,
  PRIMARY KEY (`confirmationId`),
  CONSTRAINT `DeliveryEvidence_confirmationId_fkey` FOREIGN KEY (`confirmationId`) REFERENCES `DeliveryConfirmation` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;
ALTER TABLE `SalesOrder` ADD COLUMN `deliveryShift` ENUM('AM','PM') NULL,
  ADD COLUMN `deliveryRescheduleReason` VARCHAR(500) NULL;

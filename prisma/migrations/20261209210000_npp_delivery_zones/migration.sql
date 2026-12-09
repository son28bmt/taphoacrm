CREATE TABLE `DeliveryZone` (
  `id` CHAR(36) NOT NULL, `branchId` CHAR(36) NOT NULL,
  `code` VARCHAR(30) NOT NULL, `name` VARCHAR(120) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `DeliveryZone_branchId_code_key` (`branchId`,`code`),
  CONSTRAINT `DeliveryZone_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

CREATE TABLE `DeliveryRoute` (
  `id` CHAR(36) NOT NULL, `zoneId` CHAR(36) NOT NULL,
  `code` VARCHAR(30) NOT NULL, `name` VARCHAR(120) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `DeliveryRoute_zoneId_code_key` (`zoneId`,`code`),
  CONSTRAINT `DeliveryRoute_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `DeliveryZone` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

ALTER TABLE `CustomerDeliveryPoint` ADD COLUMN `zoneId` CHAR(36) NULL,
  ADD CONSTRAINT `CustomerDeliveryPoint_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `DeliveryZone` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `DeliveryTrip` ADD COLUMN `routeId` CHAR(36) NULL,
  ADD CONSTRAINT `DeliveryTrip_routeId_fkey` FOREIGN KEY (`routeId`) REFERENCES `DeliveryRoute` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

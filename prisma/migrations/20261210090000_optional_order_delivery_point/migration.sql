ALTER TABLE `SalesOrder` DROP FOREIGN KEY `SalesOrder_deliveryPointId_fkey`;
ALTER TABLE `SalesOrder` MODIFY `deliveryPointId` CHAR(36) NULL;
ALTER TABLE `SalesOrder` ADD CONSTRAINT `SalesOrder_deliveryPointId_fkey` FOREIGN KEY (`deliveryPointId`) REFERENCES `CustomerDeliveryPoint`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

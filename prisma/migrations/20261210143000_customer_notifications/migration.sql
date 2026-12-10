ALTER TABLE `NotificationLog` DROP FOREIGN KEY `NotificationLog_requestId_fkey`;

ALTER TABLE `NotificationLog`
    MODIFY `requestId` CHAR(36) NULL,
    MODIFY `kind` ENUM('INTAKE', 'ASSIGNMENT', 'CAREER', 'QUOTE_RECEIVED', 'ORDER_APPROVED', 'ORDER_SHIPPED') NOT NULL,
    ADD COLUMN `orderId` CHAR(36) NULL,
    ADD UNIQUE INDEX `NotificationLog_orderId_kind_key` (`orderId`, `kind`),
    ADD CONSTRAINT `NotificationLog_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `Request`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT `NotificationLog_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `SalesOrder`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

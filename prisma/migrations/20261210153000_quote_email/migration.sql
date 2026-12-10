ALTER TABLE `NotificationLog`
    MODIFY `kind` ENUM('INTAKE', 'ASSIGNMENT', 'CAREER', 'QUOTE_RECEIVED', 'ORDER_APPROVED', 'ORDER_SHIPPED', 'QUOTE_SENT') NOT NULL,
    ADD COLUMN `quoteId` CHAR(36) NULL,
    ADD UNIQUE INDEX `NotificationLog_quoteId_key` (`quoteId`),
    ADD CONSTRAINT `NotificationLog_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `QuoteVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

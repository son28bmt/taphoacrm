ALTER TABLE `Customer` ADD COLUMN `priceGroup` ENUM('STANDARD', 'RESELLER', 'DISTRIBUTOR') NOT NULL DEFAULT 'STANDARD';
ALTER TABLE `Content` ADD COLUMN `groupPrices` JSON NULL;

CREATE TABLE `QuoteVersion` (
    `id` CHAR(36) NOT NULL,
    `requestId` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL,
    `priceGroup` ENUM('STANDARD', 'RESELLER', 'DISTRIBUTOR') NOT NULL,
    `customerName` VARCHAR(120) NOT NULL,
    `sellerName` VARCHAR(120) NOT NULL,
    `items` JSON NOT NULL,
    `total` DECIMAL(16, 0) NOT NULL,
    `note` VARCHAR(500) NULL,
    `reorderToken` CHAR(36) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    UNIQUE INDEX `QuoteVersion_reorderToken_key` (`reorderToken`),
    UNIQUE INDEX `QuoteVersion_requestId_version_key` (`requestId`, `version`),
    CONSTRAINT `QuoteVersion_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `Request` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

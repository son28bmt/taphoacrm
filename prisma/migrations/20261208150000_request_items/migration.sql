CREATE TABLE `RequestItem` (
    `id` CHAR(36) NOT NULL,
    `requestId` CHAR(36) NOT NULL,
    `productId` CHAR(36) NULL,
    `sku` VARCHAR(80) NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unit` ENUM('THUNG', 'LOC', 'BAO', 'HOP', 'GOI', 'CHAI', 'CAI', 'KG') NOT NULL,
    `position` INTEGER NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE INDEX `RequestItem_requestId_position_key` (`requestId`, `position`),
    CONSTRAINT `RequestItem_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `Request` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `RequestItem_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Content` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

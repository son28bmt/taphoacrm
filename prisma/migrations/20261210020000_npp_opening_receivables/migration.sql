CREATE TABLE `CreditOpening` (
    `accountId` CHAR(36) NOT NULL,
    `asOf` DATE NOT NULL,
    `amount` DECIMAL(16, 0) NOT NULL,
    `balance` DECIMAL(16, 0) NOT NULL,
    `reference` VARCHAR(120) NOT NULL,
    `accountantId` CHAR(36) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`accountId`),
    CONSTRAINT `CreditOpening_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `CreditAccount`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `CreditOpening_accountantId_fkey` FOREIGN KEY (`accountantId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

CREATE TABLE `CreditOpeningReceipt` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `accountantId` CHAR(36) NOT NULL,
    `reference` VARCHAR(120) NOT NULL,
    `amount` DECIMAL(16, 0) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    UNIQUE INDEX `CreditOpeningReceipt_accountId_reference_key` (`accountId`, `reference`),
    CONSTRAINT `CreditOpeningReceipt_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `CreditOpening`(`accountId`) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT `CreditOpeningReceipt_accountantId_fkey` FOREIGN KEY (`accountantId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

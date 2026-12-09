CREATE TABLE `CreditAccount` (
  `id` CHAR(36) NOT NULL,
  `customerId` CHAR(36) NOT NULL,
  `branchId` CHAR(36) NOT NULL,
  `limitAmount` DECIMAL(16,0) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `CreditAccount_customerId_branchId_key` (`customerId`, `branchId`),
  CONSTRAINT `CreditAccount_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CreditAccount_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

CREATE TABLE `CreditCommitment` (
  `id` CHAR(36) NOT NULL,
  `accountId` CHAR(36) NOT NULL,
  `submissionId` CHAR(36) NOT NULL,
  `amount` DECIMAL(16,0) NOT NULL,
  `balance` DECIMAL(16,0) NOT NULL,
  `finalAmount` DECIMAL(16,0) NULL,
  `reconciledAt` DATETIME(3) NULL,
  `releasedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `CreditCommitment_submissionId_key` (`submissionId`),
  INDEX `CreditCommitment_accountId_idx` (`accountId`),
  CONSTRAINT `CreditCommitment_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `CreditAccount` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CreditCommitment_submissionId_fkey` FOREIGN KEY (`submissionId`) REFERENCES `SalesOrderSubmission` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

CREATE TABLE `CreditReceipt` (
  `id` CHAR(36) NOT NULL,
  `commitmentId` CHAR(36) NOT NULL,
  `branchId` CHAR(36) NOT NULL,
  `accountantId` CHAR(36) NOT NULL,
  `reference` VARCHAR(120) NOT NULL,
  `amount` DECIMAL(16,0) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `CreditReceipt_branchId_reference_key` (`branchId`, `reference`),
  INDEX `CreditReceipt_commitmentId_idx` (`commitmentId`),
  CONSTRAINT `CreditReceipt_commitmentId_fkey` FOREIGN KEY (`commitmentId`) REFERENCES `CreditCommitment` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CreditReceipt_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CreditReceipt_accountantId_fkey` FOREIGN KEY (`accountantId`) REFERENCES `User` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

CREATE TABLE `MediaObjectStore` (
    `id` CHAR(36) NOT NULL,
    `endpoint` VARCHAR(253) NOT NULL,
    `bucket` VARCHAR(63) NOT NULL,
    `region` VARCHAR(32) NOT NULL,
    `credentials` VARCHAR(900) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `MediaObjectStore_endpoint_bucket_region_key` (`endpoint`, `bucket`, `region`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci;

ALTER TABLE `Media` MODIFY COLUMN `bytes` MEDIUMBLOB NULL,
    ADD COLUMN `size` INTEGER NULL,
    ADD COLUMN `objectKey` VARCHAR(120) NULL,
    ADD COLUMN `storeId` CHAR(36) NULL,
    ADD UNIQUE INDEX `Media_objectKey_key` (`objectKey`),
    ADD INDEX `Media_storeId_idx` (`storeId`),
    ADD CONSTRAINT `Media_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `MediaObjectStore` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

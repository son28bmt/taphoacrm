ALTER TABLE `Request`
    MODIFY COLUMN `status` ENUM('NEW', 'WORKING', 'QUOTED', 'WON', 'LOST') NOT NULL DEFAULT 'NEW',
    ADD COLUMN `followUpOn` DATE NULL,
    ADD COLUMN `lossReason` VARCHAR(500) NULL,
    ADD INDEX `Request_followUpOn_status_idx` (`followUpOn`, `status`);

ALTER TABLE `NotificationLog` ADD INDEX `NotificationLog_status_lastTriedAt_idx` (`status`, `lastTriedAt`);

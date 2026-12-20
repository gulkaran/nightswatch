DELETE FROM `company_logos`
WHERE `bytes` IS NULL
   OR `domain` LIKE '%.oraclecloud.com'
   OR `domain` LIKE '%.rippling.com'
   OR `domain` LIKE '%.gem.com'
   OR `domain` LIKE '%.dover.com'
   OR `domain` LIKE '%.avature.net'
   OR `domain` LIKE '%.ycombinator.com'
   OR `domain` LIKE '%.breezy.hr'
   OR `domain` LIKE '%.pinpointhq.com'
   OR `domain` LIKE '%.eightfold.ai'
   OR `domain` LIKE '%.workatastartup.com';

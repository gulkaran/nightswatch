UPDATE `candidate_profiles`
SET `discovery_rules_json` = json_remove(`discovery_rules_json`, '$.requiredSeniority')
WHERE json_valid(`discovery_rules_json`) = 1
  AND json_type(`discovery_rules_json`, '$.requiredSeniority') IS NOT NULL;

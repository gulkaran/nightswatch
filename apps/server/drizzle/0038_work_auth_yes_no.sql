UPDATE `candidate_profiles`
SET `work_authorization` = CASE
  WHEN lower(trim(`work_authorization`)) IN ('yes', 'no', 'unknown') THEN lower(trim(`work_authorization`))
  WHEN lower(`work_authorization`) LIKE '%not authorized%'
    OR lower(`work_authorization`) LIKE '%unauthorized%'
    OR lower(`work_authorization`) LIKE '%no work authorization%' THEN 'no'
  WHEN lower(`work_authorization`) LIKE '%authorized%'
    OR lower(`work_authorization`) LIKE '%citizen%'
    OR lower(`work_authorization`) LIKE '%permanent resident%'
    OR lower(`work_authorization`) LIKE '%green card%'
    OR lower(`work_authorization`) LIKE '%eligible%' THEN 'yes'
  ELSE 'unknown'
END;

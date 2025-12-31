export const TRADEMARK_APPEALS_DETAILED_SQL = `
WITH filtered_appeals_base AS (
    SELECT app.request_number,
           app.created_date,
           app.application_number,
           app.decision,
           app.decision_timestamp,
           CASE 
               WHEN app.decision IS NULL THEN 'ongoing'
               WHEN app.decision LIKE '%مقبول%' THEN 'approved'
               WHEN app.decision LIKE '%مرفوض%' THEN 'rejected'
               ELSE 'other'
           END AS status
    FROM int.int__tm_application_appeals app
    WHERE ($1::date IS NULL OR app.created_date >= $1::date)
      AND ($2::date IS NULL OR app.created_date <= $2::date)
      AND ($3::text IS NULL OR app.application_number ILIKE '%' || $3 || '%')
),
total_count AS (
    SELECT COUNT(*) AS total FROM filtered_appeals_base
),
paginated AS (
    SELECT * FROM filtered_appeals_base
    ORDER BY created_date DESC
    LIMIT $4 OFFSET $5
),
rejections AS (
    SELECT application_number,
           note,
           ROW_NUMBER() OVER (
             PARTITION BY application_number
             ORDER BY start_time_ DESC
           ) AS row_no
    FROM int.int__tm_transactions_camunda
    WHERE task_def_key_ = 'SEND_OFFICE_ACTION_SUB_TM'
      AND application_number IN (SELECT application_number FROM paginated)
),
similar_tm AS (
    SELECT application_number,
           note,
           REPLACE(
             REPLACE(SUBSTRING(note FROM 'رقم\\s*\\(([^)]*)\\)'), 'SA ', '')
           , ' ', '') AS similar_trademark_id
    FROM rejections
    WHERE row_no = 1
),
filtered_appeals AS (
    SELECT p.*,
           similar_tm.note,
           similar_tm.similar_trademark_id AS similar_application_number
    FROM paginated p
    LEFT JOIN similar_tm ON similar_tm.application_number = p.application_number
),
trademark_img AS (
    SELECT DISTINCT tmid, img_nexuo_id
    FROM dm_ipsearch.vw_ipsearch_trademark
    WHERE tmid IN (SELECT application_number FROM paginated)
       OR tmid IN (SELECT similar_application_number FROM filtered_appeals WHERE similar_application_number IS NOT NULL)
)
SELECT 
    p.request_number,
    TO_CHAR(p.created_date, 'YYYY-MM-DD HH24:MI') AS created_date,
    EXTRACT(YEAR FROM p.created_date::date)::int AS year_,
    EXTRACT(MONTH FROM p.created_date::date)::int AS month_,
    CEIL(EXTRACT(MONTH FROM p.created_date::date)::numeric / 3)::int AS qtr_,
    p.application_number,
    p.decision,
    p.decision_timestamp::date::text AS decision_timestamp,
    p.note,
    p.similar_application_number,
    p.status,
    'https://fileintegration.saip.gov.sa/previewFile/' || t1.img_nexuo_id || '/IPRs4TM/' AS application_number_img,
    'https://fileintegration.saip.gov.sa/previewFile/' || t2.img_nexuo_id || '/IPRs4TM/' AS similar_application_number_img,
    vw_ip.category,
    vw_ip.arabicname,
    vw_ip.englishname,
    tc.total::int AS total_records
FROM filtered_appeals p
LEFT JOIN trademark_img t1 ON p.application_number = t1.tmid
LEFT JOIN trademark_img t2 ON p.similar_application_number = t2.tmid
LEFT JOIN public.vw_ip_information_trademarks vw_ip ON vw_ip.tmid = p.application_number
CROSS JOIN total_count tc
ORDER BY p.created_date DESC;
`;

export const TRADEMARK_APPEALS_STATS_SQL = `
WITH appeals_base AS (
  SELECT
    CASE 
      WHEN app.decision IS NULL THEN 'ongoing'
      WHEN app.decision LIKE '%مقبول%' THEN 'approved'
      WHEN app.decision LIKE '%مرفوض%' THEN 'rejected'
      ELSE 'other'
    END AS status,
    -- For ongoing: use created_date, for approved/rejected: use decision_timestamp
    CASE 
      WHEN app.decision IS NULL THEN app.created_date
      ELSE app.decision_timestamp
    END AS effective_date
  FROM int.int__tm_application_appeals app
),
appeals_filtered AS (
  SELECT
    status,
    EXTRACT(YEAR FROM effective_date)::int AS year_,
    EXTRACT(MONTH FROM effective_date)::int AS month_,
    CEIL(EXTRACT(MONTH FROM effective_date)::numeric / 3)::int AS qtr_
  FROM appeals_base
  WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM effective_date) = $1)
    AND ($2::int IS NULL OR CEIL(EXTRACT(MONTH FROM effective_date)::numeric / 3) = $2)
),
monthly_pivot AS (
  SELECT
    year_,
    month_,
    qtr_,
    COALESCE(SUM(CASE WHEN status = 'ongoing'  THEN 1 END), 0) AS ongoing,
    COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 END), 0) AS approved,
    COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 END), 0) AS rejected,
    COALESCE(SUM(CASE WHEN status = 'other'    THEN 1 END), 0) AS other
  FROM appeals_filtered
  GROUP BY year_, month_, qtr_
),
totals AS (
  SELECT
    status,
    COUNT(*) AS total_count
  FROM appeals_filtered
  GROUP BY status
),
grand_total AS (
  SELECT COUNT(*) AS grand_total 
  FROM int.int__tm_application_appeals app
  WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM app.created_date) = $1)
    AND ($2::int IS NULL OR CEIL(EXTRACT(MONTH FROM app.created_date)::numeric / 3) = $2)
)
SELECT json_build_object(
  'meta', json_build_object(
    'year',        $1::int,
    'quarter',     $2::int,
    'grandTotal',  (SELECT grand_total FROM grand_total),
    'totalsByStatus', (SELECT json_object_agg(status, total_count) FROM totals)
  ),
  'chartData', (
    SELECT json_agg(
      json_build_object(
        'year',        year_,
        'month',       month_,
        'monthLabel',  to_char(make_date(year_, month_, 1), 'YYYY-MM'),
        'quarter',     qtr_,
        'ongoing',     ongoing,
        'approved',    approved,
        'rejected',    rejected,
        'other',       other
      )
      ORDER BY year_, month_
    )
    FROM monthly_pivot
  )
) AS data;
`;

import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "../prismaClient";
import { TRADEMARK_APPEALS_STATS_SQL, TRADEMARK_APPEALS_DETAILED_SQL } from "./sql/trademarkAppealsStats.sql";

const router = Router();

// Optimized endpoint for chart statistics - aggregated data
router.get(
  "/trademark-appeals/stats",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { year, quarter } = req.query;

      const yearVal = year ? parseInt(year as string, 10) : null;
      const quarterVal = quarter ? parseInt(quarter as string, 10) : null;

      // $1 = year, $2 = quarter (used for both meta and filter)
      const result = await prisma.$queryRawUnsafe(TRADEMARK_APPEALS_STATS_SQL, yearVal, quarterVal);
      const payload = (result as any[])[0]?.data ?? {
        meta: {
          year: yearVal,
          quarter: quarterVal,
          grandTotal: 0,
          totalsByStatus: {},
        },
        chartData: [],
      };

      return res.json(payload);
    } catch (error) {
      next(error);
    }
  }
);

// Detailed endpoint - only use when you need individual records (e.g., for a table view)
// Filters: dateFrom, dateTo (YYYY-MM-DD), applicationNumber (partial match)
router.get(
  "/trademark-appeals",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { dateFrom, dateTo, applicationNumber, status, page = "1", limit = "20" } = req.query;

      const pageNum = Math.max(1, parseInt(page as string) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 20));
      const offset = (pageNum - 1) * limitNum;

      // Build where clause
      const where: any = {};
      if (dateFrom || dateTo) {
        where.created_date = {};
        if (dateFrom) where.created_date.gte = new Date(dateFrom as string);
        if (dateTo) where.created_date.lte = new Date(dateTo as string);
      }
      if (applicationNumber) {
        where.request_number = { contains: applicationNumber as string, mode: 'insensitive' };
      }

      // Status filter logic
      if (status) {
        const s = (status as string).toLowerCase();
        if (s === 'ongoing') {
          where.decision = null;
        } else if (s === 'approved') {
          where.decision = { contains: 'مقبول' };
        } else if (s === 'rejected') {
          where.decision = { contains: 'مرفوض' };
        } else if (s === 'other') {
          where.AND = [
            { decision: { not: null } },
            { decision: { not: { contains: 'مقبول' } } },
            { decision: { not: { contains: 'مرفوض' } } }
          ];
        }
      }

      // Get total count and paginated data in parallel
      const [total, appeals] = await Promise.all([
        prisma.trademarkApplicationAppeal.count({ where }),
        prisma.trademarkApplicationAppeal.findMany({
          where,
          orderBy: { created_date: 'desc' },
          skip: offset,
          take: limitNum,
        })
      ]);

      // For each appeal, fetch related data
      const results = await Promise.all(
        appeals.map(async (app: any) => {
          // Get rejection note with similar trademark
          const rejection = await prisma.trademarkTransactionCamunda.findFirst({
            where: {
              application_number: app.application_number,
              task_def_key_: 'SEND_OFFICE_ACTION_SUB_TM',
            },
            orderBy: { start_time_: 'desc' },
            select: { note: true },
          });

          // Extract similar trademark ID from note
          let similar_application_number = null;
          if (rejection?.note) {
            const match = rejection.note.match(/رقم\s*\(([^)]*)\)/);
            if (match) {
              similar_application_number = match[1]
                .replace('SA ', '')
                .replace(/\s/g, '');
            }
          }

          // Get images for both trademarks in parallel
          const [mainImg, similarImg, ipInfo] = await Promise.all([
            prisma.vwIpSearchTrademark.findUnique({
              where: { tmid: app.application_number },
              select: { img_nexuo_id: true },
            }),
            similar_application_number
              ? prisma.vwIpSearchTrademark.findUnique({
                  where: { tmid: similar_application_number },
                  select: { img_nexuo_id: true },
                })
              : null,
            prisma.vwIpInformationTrademark.findUnique({
              where: { tmid: app.application_number },
              select: { category: true, arabicname: true, englishname: true },
            }),
          ]);

          // Determine status
          let status = 'other';
          if (!app.decision) status = 'ongoing';
          else if (app.decision.includes('مقبول')) status = 'approved';
          else if (app.decision.includes('مرفوض')) status = 'rejected';

          return {
            request_number: app.request_number,
            created_date: app.created_date.toISOString(),
            application_number: app.application_number,
            decision: app.decision,
            decision_timestamp: app.decision_timestamp?.toISOString().split('T')[0] || null,
            note: rejection?.note || null,
            similar_application_number,
            status,
            application_number_img: mainImg?.img_nexuo_id
              ? `https://fileintegration.saip.gov.sa/previewFile/${mainImg.img_nexuo_id}/IPRs4TM/`
              : null,
            similar_application_number_img: similarImg?.img_nexuo_id
              ? `https://fileintegration.saip.gov.sa/previewFile/${similarImg.img_nexuo_id}/IPRs4TM/`
              : null,
            category: ipInfo?.category || null,
            arabicname: ipInfo?.arabicname || null,
            englishname: ipInfo?.englishname || null,
          };
        })
      );

      return res.json({
        data: results,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          totalPages: Math.ceil(total / limitNum),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

// Vercel Serverless Function: Lấy cấu hình từ Environment Variables
export default function handler(req, res) {
  const mediaBaseUrl = process.env.MEDIA_BASE_URL || '';

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, s-maxage=300');

  res.status(200).json({
    mediaBaseUrl: mediaBaseUrl,
    hasFullApk: true,
    fullApkUrl: 'https://github.com/Siba-2005T/Toeic-master-web/releases/download/v2.1.0/ToeicMaster_Full_20_De.apk'
  });
}

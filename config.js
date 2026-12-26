/*
  미팅포인트 설정
  apiBase : 게시판·사진 제보·클릭 통계 서버 주소 (Cloudflare Worker "meetpoint-api"). 비워 두면 게시판이 '준비 중'으로 보입니다.
  kakaoKey: 카카오 지도 'JavaScript 키'를 넣으면 상세창 안에서 360° 로드뷰를 바로 돌려 볼 수 있습니다.
            비워 두면 '360° 로드뷰' 버튼이 카카오맵 로드뷰를 새 창으로 엽니다.
            (developers.kakao.com → 내 애플리케이션 → 앱 키 → JavaScript 키, 플랫폼 → Web 사이트 도메인에 https://cksejin-alt.github.io 등록)
*/
window.MEETPOINT_CONFIG = {
  apiBase: "https://meetpoint-api.bojang-plan.workers.dev",
  kakaoKey: "8e24fd4da340683aff5eb5e98e878795"
};

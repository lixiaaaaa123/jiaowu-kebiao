/* 中南民族大学单校分支配置：只服务本校。 */
window.SCHOOL_CONFIG = {
  single: true,
  id: 'scuec',
  school: '中南民族大学',
  short: '中南民大',
  appName: '中南民大课表',
  base: 'https://ssfw.scuec.edu.cn/ssfw/index.do',
  apiRoot: 'https://ssfw.scuec.edu.cn/ssfw',
  vendor: 'web',
  ssoUrl: 'https://id.scuec.edu.cn/authserver/index.do',
  template: 'scuec',
  semesterStart: '2026-08-31',
  weatherCity: { p: '湖北省', c: '武汉市', d: '洪山区' },
  match: 'scuec.edu.cn',
  whitelistText: 'id.scuec.edu.cn（统一身份认证）、ssfw.scuec.edu.cn（教务师生端）、ehall.scuec.edu.cn（信息门户）、webvpn.scuec.edu.cn（网页 VPN）、scmu.edu.cn（选课系统）',
  updateRepo: 'lixiaaaaa123/jiaowu-kebiao',
  updateTagPrefix: 'scuec-v'
};
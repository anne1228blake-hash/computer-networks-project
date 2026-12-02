# B：可靠性与网络实验

浏览器实现位于 ../frontend/js/reliable_sender.js、reconnect_sync.js、network_simulator.js。本目录保存规则与实验记录，避免另写重复实现。

负责持久待发队列、operation_id/client_seq、ACK、有限退避重试、重连补发、延迟/断连/重复投递和指标事件。服务端查重与事务由 A 实现。指标包括 RTT、队列长度、重试数、服务端去重数、恢复耗时；具体事件契约见 docs/protocol.md，待共同确认。

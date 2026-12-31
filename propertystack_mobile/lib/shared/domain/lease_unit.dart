import 'package:freezed_annotation/freezed_annotation.dart';

part 'lease_unit.freezed.dart';
part 'lease_unit.g.dart';

@freezed
class LeaseUnit with _$LeaseUnit {
  const factory LeaseUnit({
    String? id,
    String? unitNumber,
    String? type,
    String? status,
  }) = _LeaseUnit;

  factory LeaseUnit.fromJson(Map<String, dynamic> json) =>
      _$LeaseUnitFromJson(json);
}
